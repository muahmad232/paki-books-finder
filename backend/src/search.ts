import { randomUUID } from 'node:crypto';
import { Queue, Worker, type ConnectionOptions } from 'bullmq';
import type { Logger } from 'pino';
import type { Config } from './config.js';
import { State } from './state.js';
import { Database } from './database.js';
import { StoreHttp } from './http.js';
import { searchStore } from './connectors.js';
import { digest, searchIdentity } from './normalize.js';
import { selectedStores, storeById } from './stores.js';
import { normalizeOffer, filterListings, offerFacets } from './filters.js';
import { SourceError, type Offer, type OfferFilters, type SearchInput, type SearchJob, type SearchTask, type SourceResult, type Store } from './types.js';

export type Runner = (store: Store, query: string) => Promise<Offer[]>;
export class SearchService {
  readonly defaultStoreIds: string[];
  private queue?: Queue<SearchTask>;
  private worker?: Worker<SearchTask>;
  private local: SearchTask[] = [];
  private active = new Set<Promise<void>>();
  private stopping = false;
  private heartbeat?: NodeJS.Timeout;
  private runner: Runner;
  constructor(private config: Config, readonly state: State, readonly database: Database, private logger: Logger, runner?: Runner) {
    this.defaultStoreIds = selectedStores(config.defaultStores);
    const http = new StoreHttp(config, state);
    this.runner = runner ?? ((store, query) => searchStore(store, query, http, config));
  }
  async initialize() {
    await this.state.connect(); await this.database.initialize();
    if (this.state.redis) {
      const endpoint = new URL(this.config.REDIS_URL);
      const connection: ConnectionOptions = { host: endpoint.hostname, port: Number(endpoint.port || 6379),
        username: endpoint.username ? decodeURIComponent(endpoint.username) : undefined,
        password: endpoint.password ? decodeURIComponent(endpoint.password) : undefined,
        db: endpoint.pathname.length > 1 ? Number(endpoint.pathname.slice(1)) : 0,
        tls: endpoint.protocol === 'rediss:' ? { servername: endpoint.hostname } : undefined,
        maxRetriesPerRequest: null, connectTimeout: 5000,
      };
      const name = 'store-search', prefix = `${this.config.REDIS_PREFIX}-queue`;
      this.queue = new Queue<SearchTask>(name, { connection, prefix,
        defaultJobOptions: { attempts: 1, removeOnComplete: { age: 3600, count: 2000 }, removeOnFail: { age: 86400, count: 1000 } } });
      if (this.config.SERVICE_ROLE !== 'api') {
        this.worker = new Worker<SearchTask>(name, async job => { await this.run(job.data); }, {
          connection, prefix, concurrency: this.config.STORE_CONCURRENCY,
        });
        this.worker.on('failed', (job) => {
          if (job) void this.state.finish(job.data.jobId, { storeId: job.data.storeId, status: 'error', offers: [], durationMs: 0,
            checkedAt: new Date().toISOString(), cached: false, message: 'Worker failed; search can be retried' }).catch(() => {});
        });
        this.worker.on('error', () => this.logger.error('Search worker connection error'));
        await this.worker.waitUntilReady();
        const pulse = () => this.state.put('worker-heartbeat', Date.now(), 45);
        await pulse();
        this.heartbeat = setInterval(() => { void pulse().catch(() => this.logger.error('Worker heartbeat failed')); }, 15000).unref();
      }
      await this.queue.waitUntilReady();
    }
  }
  async start(input: SearchInput): Promise<{ job: SearchJob; reused: boolean }> {
    if (this.stopping) throw new Error('Service is shutting down');
    const counts = this.queue ? await this.queue.getJobCounts('wait', 'prioritized') : null;
    const waiting = counts ? (counts.wait ?? 0) + (counts.prioritized ?? 0) : this.local.length;
    if (waiting + input.storeIds.length > this.config.MAX_PENDING_TASKS) throw new Error('Search queue is at capacity');
    const query = input.query.trim().replace(/\s+/g, ' '), ids = [...new Set(input.storeIds)].sort((a,b) =>
      (storeById.get(a)?.priority ?? 50) - (storeById.get(b)?.priority ?? 50) || a.localeCompare(b));
    const fingerprint = digest(JSON.stringify(['v3', searchIdentity(query), [...ids].sort(), input.availability, input.filters ?? {}]));
    const sharedKey = `shared:${fingerprint}`, lock = randomUUID();
    const existing = await this.state.get<string>(sharedKey);
    if (existing && !input.refresh) { const job = await this.get(existing); if (job && job.state !== 'completed') return { job, reused: true }; }
    if (!await this.state.claim(`search-create:${fingerprint}`, lock, 5000)) {
      // A simultaneous caller is creating the same job. Retry briefly, not another source search.
      for (let n = 0; n < 10; n++) {
        await new Promise(resolve => setTimeout(resolve, 50));
        const id = await this.state.get<string>(sharedKey); const job = id ? await this.get(id) : null;
        if (job) return { job, reused: true };
      }
      throw new Error('Search creation busy; retry shortly');
    }
    try {
      const id = randomUUID(), now = new Date().toISOString();
      const job: SearchJob = { id, query, availability: input.availability, filters: input.filters, state: 'running', createdAt: now,
        expiresAt: new Date(Date.now() + this.config.JOB_TTL_SECONDS * 1000).toISOString(),
        sources: ids.map(storeId => ({ storeId, status: 'pending', offers: [], durationMs: 0, checkedAt: now, cached: false })),
      };
      await this.state.put(`job:${id}`, job, this.config.JOB_TTL_SECONDS);
      await this.state.put(sharedKey, id, this.config.JOB_TTL_SECONDS);
      const tasks = ids.map(storeId => ({ jobId: id, storeId, query, refresh: input.refresh }));
      try {
        if (this.queue) await this.queue.addBulk(tasks.map(data => ({ name: 'search-store', data, opts: { jobId: `${id}-${data.storeId}`, priority: storeById.get(data.storeId)?.priority ?? 50 } })));
        else { this.local.push(...tasks); this.pump(); }
      } catch {
        for (const task of tasks) await this.state.finish(id, { storeId: task.storeId, status: 'error', offers: [], durationMs: 0, checkedAt: now, cached: false, message: 'Search queue unavailable' });
        throw new Error('Search queue unavailable');
      }
      return { job, reused: false };
    } finally { await this.state.release(`search-create:${fingerprint}`, lock); }
  }
  private pump() {
    while (!this.stopping && this.active.size < this.config.STORE_CONCURRENCY && this.local.length) {
      const task = this.local.shift()!;
      const promise = this.run(task).catch(() => this.logger.error({ storeId: task.storeId }, 'Search task failed')).finally(() => { this.active.delete(promise); this.pump(); });
      this.active.add(promise);
    }
  }
  private async run(task: SearchTask) {
    const started = Date.now(), store = storeById.get(task.storeId)!;
    const cacheKey = `result:v3:${store.id}:${digest(searchIdentity(task.query))}`;
    let result: SourceResult;
    const cached = task.refresh ? null : await this.state.get<SourceResult>(cacheKey);
    if (cached) result = { ...cached, cached: true };
    else {
      try {
        const offers = (await this.runner(store, task.query)).map(normalizeOffer);
        result = { storeId: store.id, status: offers.length ? 'matched' : 'no_match', offers,
          durationMs: Date.now() - started, checkedAt: new Date().toISOString(), cached: false };
        await this.state.put(cacheKey, result, offers.length ? this.config.RESULT_CACHE_SECONDS : this.config.NO_MATCH_CACHE_SECONDS);
      } catch (error) {
        const sourceError = error instanceof SourceError ? error : new SourceError('error', 'Source processing failed');
        result = { storeId: store.id, status: sourceError.status, offers: [], durationMs: Date.now() - started,
          checkedAt: new Date().toISOString(), cached: false, message: sourceError.message, retryAt: sourceError.retryAt };
      }
    }
    // Publish before durable bookkeeping so database latency cannot hide a fast result.
    await this.state.finish(task.jobId, result);
    try { await this.database.record(task.jobId, task.query, result); }
    catch { this.logger.error({ storeId: store.id }, 'Could not persist source result'); }
  }
  get(id: string) { return this.state.get<SearchJob>(`job:${id}`); }
  view(job: SearchJob, overrides?: OfferFilters) {
    const sources = job.sources.map(({ offers, ...source }) => ({ ...source, matchedOffers: offers.length,
      availableOffers: offers.filter(o => o.availability === 'in_stock').length }));
    const all = job.sources.flatMap(s => s.offers).map(normalizeOffer);
    const filters = {availability: job.availability, ...(overrides ?? job.filters)};
    const offers = filterListings(all, filters);
    return { id: job.id, query: job.query, state: job.state, availability: filters.availability, filters, facets: offerFacets(all), totalOffers: all.length, createdAt: job.createdAt, expiresAt: job.expiresAt,
      progress: { total: sources.length, completed: sources.filter(s => s.status !== 'pending').length,
        successful: sources.filter(s => ['matched', 'no_match'].includes(s.status)).length,
        failed: sources.filter(s => !['matched', 'no_match', 'pending'].includes(s.status)).length }, sources, offers,
      coverage: 'Bounded searches on selected sources; errors and no-match results are distinct. Retailer stock is not a fulfillment guarantee.' };
  }
  async healthy() {
    try {
      await this.state.healthy(); await this.database.healthy();
      if (this.config.SERVICE_ROLE === 'api' && !await this.state.get<number>('worker-heartbeat')) return false;
      return true;
    } catch { return false; }
  }
  async close() {
    this.stopping = true;
    clearInterval(this.heartbeat);
    // Pending local tasks are completed as errors rather than leaving clients waiting forever.
    for (const task of this.local.splice(0)) await this.state.finish(task.jobId, { storeId: task.storeId, status: 'error', offers: [], durationMs: 0,
      checkedAt: new Date().toISOString(), cached: false, message: 'Service shutting down; retry search' });
    await this.worker?.close(); await Promise.allSettled(this.active); await this.queue?.close();
    await this.database.close(); await this.state.close();
  }
}
