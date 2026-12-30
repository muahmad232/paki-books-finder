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
import { Resources, SnapshotLimitError } from './resources.js';
import { SourceError, type BatchJob, type Offer, type OfferFilters, type SearchInput, type SearchJob, type SearchTask, type SourceResult, type Store } from './types.js';

export type Runner = (store: Store, query: string) => Promise<Offer[]>;
export class SearchService {
  readonly defaultStoreIds: string[];
  private queue?: Queue<SearchTask>;
  private worker?: Worker<SearchTask>;
  private local: SearchTask[] = [];
  private active = new Set<Promise<void>>();
  private stopping = false;
  private heartbeat?: NodeJS.Timeout;
  private dispatcher?: NodeJS.Timeout;
  private dispatching = false;
  readonly resources: Resources;
  private runner: Runner;
  constructor(private config: Config, readonly state: State, readonly database: Database, private logger: Logger, runner?: Runner, resources?: Resources) {
    this.resources = resources ?? new Resources(config);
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
      await this.queue.setGlobalConcurrency(this.config.STORE_CONCURRENCY);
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
    this.dispatcher = setInterval(() => { void this.dispatchBatches().catch(() => this.logger.warn('Batch dispatcher will retry')); }, 2000).unref();
    await this.dispatchBatches();
  }
  async start(input: SearchInput): Promise<{ job: SearchJob; reused: boolean }> {
    if (this.stopping) throw new Error('Service is shutting down');
    this.resources.assertAvailable();
    const query = input.query.trim().replace(/\s+/g, ' '), ids = [...new Set(input.storeIds)].sort((a,b) =>
      (storeById.get(a)?.priority ?? 50) - (storeById.get(b)?.priority ?? 50) || a.localeCompare(b));
    const fingerprint = digest(JSON.stringify(['v5', searchIdentity(query), [...ids].sort(), input.availability, input.filters ?? {}]));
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
      const tasks = ids.map(storeId => ({ jobId: id, storeId, query, refresh: input.refresh }));
      try {
        await this.admit(async () => {
          if (await this.waiting() + tasks.length > this.config.MAX_PENDING_TASKS) throw new Error('Search queue is at capacity');
          await this.state.put(`job:${id}`, job, this.config.JOB_TTL_SECONDS);
          await this.enqueue(tasks);
          await this.state.put(sharedKey, id, this.config.JOB_TTL_SECONDS);
        });
      } catch {
        for (const task of tasks) await this.state.finish(id, { storeId: task.storeId, status: 'error', offers: [], durationMs: 0, checkedAt: now, cached: false, message: 'Search queue unavailable' });
        throw new Error('Search queue unavailable');
      }
      return { job, reused: false };
    } finally { await this.state.release(`search-create:${fingerprint}`, lock); }
  }
  private async admit<T>(work: () => Promise<T>): Promise<T> {
    const token = randomUUID(), key = 'queue-admission', ttl = 30000;
    let acquired = false;
    for (let n = 0; n < 100 && !this.stopping; n++) {
      acquired = await this.state.claim(key, token, ttl);
      if (acquired) break;
      await new Promise(resolve => setTimeout(resolve, 20));
    }
    if (!acquired) throw new Error('Search queue busy; retry shortly');
    // All producers, including other API/worker processes, use this lease.
    const renew = setInterval(() => { void this.state.extend(key, token, ttl).catch(() => {}); }, 10000).unref();
    try { return await work(); }
    finally { clearInterval(renew); await this.state.release(key, token); }
  }
  private async waiting() {
    if (!this.queue) return this.local.length;
    const counts = await this.queue.getJobCounts('wait', 'prioritized');
    return (counts.wait ?? 0) + (counts.prioritized ?? 0);
  }
  async queueStats() {
    const counts = this.queue ? await this.queue.getJobCounts('active') : null;
    return { waiting: await this.waiting(), active: counts ? counts.active ?? 0 : this.active.size, capacity: this.config.MAX_PENDING_TASKS };
  }
  private async enqueue(tasks: SearchTask[]) {
    if (!tasks.length) return;
    if (this.queue) await this.queue.addBulk(tasks.map(data => ({ name: 'search-store', data, opts: { jobId: `${data.jobId}-${data.storeId}`, priority: storeById.get(data.storeId)?.priority ?? 50 } })));
    else { this.local.push(...tasks); this.pump(); }
  }
  async startBatch(queries: string[], overrides: string[]) {
    if (this.stopping) throw new Error('Service is shutting down');
    this.resources.assertAvailable();
    const ids = selectedStores(overrides.length ? overrides : this.defaultStoreIds);
    const normalized = queries.map(query => query.trim().replace(/\s+/g, ' '));
    const fingerprint = digest(JSON.stringify([normalized.map(searchIdentity), [...ids].sort()]));
    const batch = await this.admit(async () => {
      const existing = await this.state.get<string>(`batch-shared:${fingerprint}`);
      const previous = existing ? await this.getBatch(existing) : null;
      if (previous && previous.state !== 'completed') return previous;
      const active = await this.state.get<string[]>('batch-active') ?? [];
      const live: string[] = [];
      for (const id of active) if (await this.state.exists(`batch:${id}`)) live.push(id);
      if (live.length >= this.config.MAX_PENDING_BATCHES) throw new Error('Batch queue is at capacity');
      const id = randomUUID(), now = new Date().toISOString();
      const meta: BatchJob = { id, queries: normalized, storeIds: ids, jobIds: normalized.map(() => randomUUID()), cursor: 0, createdAt: now, expiresAt: new Date(Date.now() + this.config.BATCH_TTL_SECONDS * 1000).toISOString() };
      for (let index = 0; index < normalized.length; index++) {
        const job: SearchJob = { id: meta.jobIds[index]!, batchId: id, query: normalized[index]!, availability: 'all', state: 'running', createdAt: now, expiresAt: meta.expiresAt,
          sources: ids.map(storeId => ({ storeId, status: 'pending', offers: [], durationMs: 0, checkedAt: now, cached: false })) };
        await this.state.put(`job:${job.id}`, job, this.config.BATCH_TTL_SECONDS);
      }
      await this.state.put(`batch:${id}`, meta, this.config.BATCH_TTL_SECONDS);
      await this.state.put('batch-active', [...live, id], this.config.BATCH_TTL_SECONDS);
      await this.state.put(`batch-shared:${fingerprint}`, id, this.config.BATCH_TTL_SECONDS);
      return (await this.getBatch(id))!;
    });
    // Acceptance is independent of how many source tasks fit right now.
    void this.dispatchBatches().catch(() => this.logger.warn('Batch accepted; dispatcher will retry'));
    return batch;
  }
  async dispatchBatches() {
    if (this.stopping || this.dispatching || this.resources.pressured) return;
    this.dispatching = true;
    try {
      await this.admit(async () => {
        let room = this.config.MAX_PENDING_TASKS - await this.waiting();
        const active = await this.state.get<string[]>('batch-active') ?? [], remaining: string[] = [];
        for (const id of active) {
          const batch = await this.state.get<BatchJob>(`batch:${id}`);
          if (!batch) continue;
          const total = batch.queries.length * batch.storeIds.length;
          // A small round-robin chunk prevents one batch from filling the queue.
          const count = Math.min(Math.max(room, 0), total - batch.cursor, batch.queries.length);
          const tasks: SearchTask[] = [];
          for (let offset = 0; offset < count; offset++) {
            const cursor = batch.cursor + offset, book = cursor % batch.queries.length, store = Math.floor(cursor / batch.queries.length);
            tasks.push({ jobId: batch.jobIds[book]!, query: batch.queries[book]!, storeId: batch.storeIds[store]!, refresh: false });
          }
          await this.enqueue(tasks);
          batch.cursor += count; room -= count;
          await this.state.put(`batch:${id}`, batch, Math.max(1, Math.ceil((Date.parse(batch.expiresAt) - Date.now()) / 1000)));
          if (batch.cursor < total) remaining.push(id);
        }
        if (remaining.length > 1) remaining.push(remaining.shift()!);
        await this.state.put('batch-active', remaining, this.config.BATCH_TTL_SECONDS);
      });
    } finally { this.dispatching = false; }
  }
  async getBatch(id: string) {
    this.resources.assertAvailable();
    const batch = await this.state.get<BatchJob>(`batch:${id}`);
    if (!batch) return null;
    const books = []; let bytes = 0;
    for (let index = 0; index < batch.jobIds.length; index++) {
      const job = await this.get(batch.jobIds[index]!);
      if (!job) return null;
      const status = job.state === 'completed' ? 'completed' : batch.cursor > index ? 'running' : 'queued';
      this.resources.assertAvailable();
      const book = { query: batch.queries[index]!, status, snapshot: this.view(job) };
      bytes += Buffer.byteLength(JSON.stringify(book));
      if (bytes > this.config.MAX_BATCH_SNAPSHOT_BYTES - 1024) throw new SnapshotLimitError('Batch results are too large; select fewer books or bookstores');
      books.push(book);
    }
    const state = books.every(book => book.status === 'completed') ? 'completed' : 'running';
    return { id, state, createdAt: batch.createdAt, expiresAt: batch.expiresAt, books };
  }
  private pump() {
    while (!this.stopping && this.active.size < this.config.STORE_CONCURRENCY && this.local.length) {
      const task = this.local.shift()!;
      const promise = this.run(task).catch(() => this.logger.error({ storeId: task.storeId }, 'Search task failed')).finally(() => { this.active.delete(promise); this.pump(); });
      this.active.add(promise);
    }
  }
  private async run(task: SearchTask) {
    if (!await this.state.exists(`job:${task.jobId}`)) return;
    const started = Date.now(), store = storeById.get(task.storeId)!;
    const cacheKey = `result:v5:${store.id}:${digest(searchIdentity(task.query))}`;
    let result: SourceResult;
    const cached = task.refresh ? null : await this.state.get<SourceResult>(cacheKey);
    if (cached && Buffer.byteLength(JSON.stringify(cached.offers)) <= this.config.MAX_SOURCE_RESULT_BYTES) result = { ...cached, cached: true };
    else {
      try {
        if (this.resources.pressured) throw new SourceError('error', 'Server memory pressure; source was not fetched. Retry later.');
        const offers = (await this.runner(store, task.query)).map(normalizeOffer);
        if (Buffer.byteLength(JSON.stringify(offers)) > this.config.MAX_SOURCE_RESULT_BYTES)
          throw new SourceError('unsupported', 'Source result exceeded the safe size limit');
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
    clearInterval(this.dispatcher);
    while (this.dispatching) await new Promise(resolve => setTimeout(resolve, 20));
    // Pending local tasks are completed as errors rather than leaving clients waiting forever.
    for (const task of this.local.splice(0)) await this.state.finish(task.jobId, { storeId: task.storeId, status: 'error', offers: [], durationMs: 0,
      checkedAt: new Date().toISOString(), cached: false, message: 'Service shutting down; retry search' });
    await this.worker?.close(); await Promise.allSettled(this.active); await this.queue?.close();
    await this.database.close(); await this.state.close();
  }
}
