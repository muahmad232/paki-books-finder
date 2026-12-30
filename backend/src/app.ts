import { randomUUID, timingSafeEqual } from 'node:crypto';
import express, { type ErrorRequestHandler, type RequestHandler, type Response } from 'express';
import cors from 'cors';
import helmet from 'helmet';
import { rateLimit } from 'express-rate-limit';
import { z } from 'zod';
import type { Logger } from 'pino';
import type { Config } from './config.js';
import type { SearchService } from './search.js';
import { storeById, stores } from './stores.js';
import { offerFilterSchema, queryFilters } from './filters.js';
import { SnapshotLimitError } from './resources.js';

const searchSchema = z.object({
  query: z.string().trim().min(2).max(240).refine(v => !/[\u0000-\u001f\u007f]/.test(v), 'Control characters are not allowed'),
  storeIds: z.array(z.string().max(60)).min(1).max(32).optional(),
  availability: z.enum(['in_stock', 'all']).default('in_stock'),
  filters: offerFilterSchema.refine(filters=>filters.availability===undefined,{message:'Use the top-level availability field'}).optional(),
  refresh: z.boolean().default(false),
}).strict();
const jobIdSchema = z.uuid();
const batchSchema = z.object({
  queries: z.array(searchSchema.shape.query).min(2).max(20).refine(queries => new Set(queries.map(query => query.toLowerCase().replace(/\s+/g, ' '))).size === queries.length, 'Books must be distinct'),
  storeIds: searchSchema.shape.storeIds,
}).strict();
function authorized(received: string | undefined, expected: string) {
  if (!expected || !received) return false;
  const a = Buffer.from(received), b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}
export function createApp(config: Config, service: SearchService, logger: Logger) {
  const app = express(); app.disable('x-powered-by'); app.set('trust proxy', config.trustProxy);
  app.use(helmet());
  app.use(cors({ origin: config.origins, methods: ['GET', 'POST', 'OPTIONS'], allowedHeaders: ['Content-Type', 'X-API-Key'] }));
  app.use(express.json({ limit: '32kb' }));
  app.use((req, res, next) => {
    const requestId = randomUUID(), started = Date.now(); res.setHeader('X-Request-ID', requestId);
    res.on('finish', () => logger.info({ requestId, method: req.method, path: req.path, status: res.statusCode, durationMs: Date.now() - started }, 'HTTP request'));
    next();
  });
  app.get('/', (_req, res) => res.json({ name: 'Pakistan Books Search API', version: '1.0.0', stores: '/api/v1/stores', docs: 'See backend/README.md and openapi.yaml' }));
  app.get('/health/live', (_req, res) => res.json({ status: 'ok' }));
  app.get('/health/ready', async (_req, res) => {
    const healthy = await service.healthy(); res.status(healthy ? 200 : 503).json({ status: healthy ? 'ready' : 'unavailable',
      database: config.DATABASE_URL ? 'configured' : 'disabled', redis: config.REDIS_URL ? 'configured' : 'memory', role: config.SERVICE_ROLE,
      resources: { rssMB: service.resources.rssMB, heapMB: service.resources.heapMB, softLimitMB: config.MEMORY_SOFT_LIMIT_MB, heapSoftLimitMB: config.HEAP_SOFT_LIMIT_MB, pressured: service.resources.pressured } });
  });
  const redis = service.state.redis;
  const sharedRateStore = (kind: 'read' | 'write') => redis ? {
    localKeys: false,
    async increment(key: string) {
      const result = await redis.eval("local n=redis.call('incr',KEYS[1]); if n==1 then redis.call('pexpire',KEYS[1],ARGV[1]) end; return {n,redis.call('pttl',KEYS[1])}",
        1, service.state.key(`api-${kind}-limit:${key}`), config.RATE_LIMIT_WINDOW_MS) as [number, number];
      return { totalHits: Number(result[0]), resetTime: new Date(Date.now() + Number(result[1])) };
    },
    async decrement(key: string) { await redis.decr(service.state.key(`api-${kind}-limit:${key}`)); },
    async resetKey(key: string) { await redis.del(service.state.key(`api-${kind}-limit:${key}`)); },
  } : undefined;
  // Batch searches reuse single-book jobs. Reading their progress must not
  // consume the same allowance as creating searches (including legacy GET).
  const startsSearch = (req: express.Request) => req.method === 'POST' || /^\/v1\/search\/?$/i.test(req.path);
  app.use('/api', rateLimit({ windowMs: config.RATE_LIMIT_WINDOW_MS, limit: config.RATE_LIMIT_MAX,
    skip: req => !startsSearch(req),
    standardHeaders: 'draft-8', legacyHeaders: false, store: sharedRateStore('write'),
    message: { error: { code: 'RATE_LIMITED', message: 'Too many requests; retry after the indicated window.' } },
  }));
  app.use('/api', rateLimit({ windowMs: config.RATE_LIMIT_WINDOW_MS, limit: config.RATE_LIMIT_MAX * 4,
    skip: startsSearch,
    standardHeaders: 'draft-8', legacyHeaders: false, store: sharedRateStore('read'),
    message: { error: { code: 'RATE_LIMITED', message: 'Too many requests; retry after the indicated window.' } },
  }));
  app.get('/api/v1/stores', (_req, res) => res.json({ defaultStoreIds: service.defaultStoreIds, stores: stores.filter(store => !store.retired) }));
  const search: RequestHandler = async (req, res) => {
    const getFilters = queryFilters(req.query);
    if(req.method === 'GET' && !getFilters.success) { res.status(400).json({error:{code:'INVALID_FILTERS'}}); return; }
    const input = req.method === 'GET' ? {
      query: req.query.q,
      ...(typeof req.query.stores === 'string' ? { storeIds: req.query.stores.split(',') } : {}),
      ...(req.query.availability ? { availability: req.query.availability } : {}),
      ...(getFilters.success ? {filters:{...getFilters.data,availability:undefined}} : {}),
    } : req.body;
    const parsed = searchSchema.safeParse(input);
    if (!parsed.success) { res.status(400).json({ error: { code: 'INVALID_SEARCH', fields: parsed.error.issues.map(i => ({ field: i.path.join('.'), message: i.message })) } }); return; }
    const ids = [...new Set(parsed.data.storeIds ?? service.defaultStoreIds)];
    const invalid = ids.filter(id => !storeById.get(id)?.enabled);
    if (invalid.length) { res.status(400).json({ error: { code: 'INVALID_STORES', message: 'Unknown or disabled source IDs', storeIds: invalid } }); return; }
    if (parsed.data.refresh && !authorized(req.get('X-API-Key'), config.ADMIN_API_KEY)) {
      res.status(403).json({ error: { code: 'REFRESH_FORBIDDEN', message: 'Forced refresh requires the configured admin API key' } }); return;
    }
    const { job, reused } = await service.start({ ...parsed.data, storeIds: ids });
    const location = `/api/v1/searches/${job.id}`; res.setHeader('Location', location);
    res.status(202).json({ ...service.view(job), reused, links: { results: location, events: `${location}/events` } });
  };
  app.post('/api/v1/searches', search);
  app.get('/api/v1/search', search);
  const encodeBatch = (value: NonNullable<Awaited<ReturnType<SearchService['getBatch']>>>) => {
    const raw = JSON.stringify(value);
    if (Buffer.byteLength(raw) > config.MAX_BATCH_SNAPSHOT_BYTES) throw new SnapshotLimitError('Batch results are too large');
    return raw;
  };
  app.post('/api/v1/batches', async (req, res) => {
    const parsed = batchSchema.safeParse(req.body);
    if (!parsed.success) { res.status(400).json({ error: { code: 'INVALID_BATCH' } }); return; }
    if (parsed.data.storeIds?.some(id => !storeById.get(id)?.enabled || storeById.get(id)?.retired)) {
      res.status(400).json({ error: { code: 'INVALID_STORES' } }); return;
    }
    const batch = await service.startBatch(parsed.data.queries, parsed.data.storeIds ?? []);
    res.setHeader('Location', `/api/v1/batches/${batch.id}`);
    res.status(202).type('json').send(encodeBatch(batch));
  });
  let batchReaders = 0;
  app.get('/api/v1/batches/:id', async (req, res) => {
    if (!jobIdSchema.safeParse(req.params.id).success) { res.status(400).json({ error: { code: 'INVALID_BATCH_ID' } }); return; }
    if (batchReaders >= 2) { res.setHeader('Retry-After', '5'); res.status(503).json({ error: { code: 'VIEW_CAPACITY' } }); return; }
    batchReaders++;
    try {
      const batch = await service.getBatch(req.params.id);
      if (!batch) { res.status(404).json({ error: { code: 'BATCH_NOT_FOUND' } }); return; }
      res.setHeader('Cache-Control', 'no-store'); res.type('json').send(encodeBatch(batch));
    } finally { batchReaders--; }
  });
  app.get('/api/v1/searches/:id', async (req, res) => {
    const filters = queryFilters(req.query);
    if(!filters.success) { res.status(400).json({error:{code:'INVALID_FILTERS'}}); return; }
    if (!jobIdSchema.safeParse(req.params.id).success) { res.status(400).json({ error: { code: 'INVALID_JOB_ID' } }); return; }
    const job = await service.get(req.params.id);
    if (!job) { res.status(404).json({ error: { code: 'SEARCH_NOT_FOUND', message: 'Search expired or does not exist' } }); return; }
    res.setHeader('Cache-Control', 'no-store'); res.json(service.view(job,Object.keys(filters.data).length ? filters.data : undefined));
  });
  let streams = 0;
  const stream = async <T extends { state: string }>(res: Response, read: () => Promise<T | null>, encode: (value: T) => string = JSON.stringify) => {
    if (streams >= config.MAX_LIVE_STREAMS || service.resources.pressured) {
      res.setHeader('Retry-After', '5'); res.status(503).json({ error: { code: 'STREAM_CAPACITY', message: 'Poll the results endpoint instead' } }); return;
    }
    streams++;
    let previous = '', stopped = false, busy = false, ticks = 0;
    let interval: NodeJS.Timeout | undefined, deadline: NodeJS.Timeout | undefined;
    res.once('close', () => { stopped = true; streams--; clearInterval(interval); clearTimeout(deadline); });
    try {
      const initial = await read();
      if (stopped) return;
      if (!initial) { res.status(404).json({ error: { code: 'SEARCH_NOT_FOUND' } }); return; }
      res.set({ 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache, no-transform', Connection: 'keep-alive', 'X-Accel-Buffering': 'no' });
      res.flushHeaders();
      const emit = (value: T) => {
        const raw = encode(value);
        if (raw !== previous) {
          const writable = res.write(`event: ${value.state === 'completed' ? 'complete' : 'snapshot'}\ndata: ${raw}\n\n`);
          previous = raw; if (!writable) res.end();
        } else if (++ticks % 15 === 0) { if (!res.write(': heartbeat\n\n')) res.end(); }
        if (value.state === 'completed') res.end();
      };
      emit(initial);
      if (initial.state === 'completed' || res.writableEnded) return;
      interval = setInterval(() => {
        if (busy || stopped) return;
        busy = true;
        void read().then(value => {
          if (stopped) return;
          if (!value) { res.write('event: expired\ndata: {}\n\n'); res.end(); }
          else emit(value);
        }).catch(() => { if (!stopped) { res.write('event: unavailable\ndata: {}\n\n'); res.end(); } }).finally(() => { busy = false; });
      }, 2000);
      deadline = setTimeout(() => { res.write('event: reconnect\ndata: {}\n\n'); res.end(); }, 180000);
    } catch {
      if (res.headersSent) { res.write('event: unavailable\ndata: {}\n\n'); res.end(); }
      else res.status(503).json({ error: { code: 'SERVICE_UNAVAILABLE' } });
    }
  };
  app.get('/api/v1/batches/:id/events', async (req, res) => {
    if (!jobIdSchema.safeParse(req.params.id).success) { res.status(400).json({ error: { code: 'INVALID_BATCH_ID' } }); return; }
    await stream(res, () => service.getBatch(req.params.id as string), encodeBatch);
  });
  app.get('/api/v1/searches/:id/events', async (req, res) => {
    const filters = queryFilters(req.query);
    if(!filters.success) { res.status(400).json({error:{code:'INVALID_FILTERS'}}); return; }
    if (!jobIdSchema.safeParse(req.params.id).success) { res.status(400).json({ error: { code: 'INVALID_JOB_ID' } }); return; }
    await stream(res, async () => {
      service.resources.assertAvailable();
      const job = await service.get(req.params.id as string);
      return job ? service.view(job, Object.keys(filters.data).length ? filters.data : undefined) : null;
    });
  });
  app.use((_req, res) => res.status(404).json({ error: { code: 'NOT_FOUND' } }));
  const errors: ErrorRequestHandler = (error, _req, res, _next) => {
    if (res.headersSent) { res.end(); return; }
    if (error?.type === 'entity.too.large') { res.status(413).json({ error: { code: 'BODY_TOO_LARGE' } }); return; }
    if (error instanceof SnapshotLimitError) { res.status(413).json({ error: { code: 'RESULT_TOO_LARGE', message: 'Select fewer books or bookstores' } }); return; }
    if (error?.type === 'entity.parse.failed') { res.status(400).json({ error: { code: 'INVALID_JSON' } }); return; }
    logger.error('API request failed; details omitted to protect connection credentials');
    res.status(503).json({ error: { code: 'SERVICE_UNAVAILABLE', message: 'Please retry shortly' } });
  };
  app.use(errors); return app;
}
