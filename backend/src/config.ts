import 'dotenv/config';
import { z } from 'zod';

const boolean = (fallback: boolean) => z.preprocess(
  value => value === undefined || value === '' ? fallback : value === 'true' ? true : value === 'false' ? false : value,
  z.boolean(),
);
const integer = (fallback: number, min: number, max: number) => z.coerce.number().int().min(min).max(max).default(fallback);
const schema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  HOST: z.string().default('0.0.0.0'), PORT: integer(4000, 1, 65535),
  CORS_ORIGINS: z.string().default('http://localhost:5173,http://localhost:3000'),
  LOG_LEVEL: z.enum(['silent', 'fatal', 'error', 'warn', 'info', 'debug', 'trace']).default('info'),
  SERVICE_ROLE: z.enum(['standalone', 'api', 'worker']).default('standalone'),
  REQUIRE_DATABASE: boolean(false), REQUIRE_REDIS: boolean(false),
  DATABASE_URL: z.string().default(''), DATABASE_SSL: boolean(true), DATABASE_POOL_MAX: integer(5, 1, 50),
  DATABASE_SSL_CA_FILE: z.string().default(''),
  CHECK_RETENTION_DAYS: integer(30, 1, 365),
  REDIS_URL: z.string().default(''), REDIS_PREFIX: z.string().regex(/^[a-zA-Z0-9_-]+$/).default('pakistan-books'),
  CRAWLER_USER_AGENT: z.string().min(10).default('PakistanBooksSearch/1.0 (+mailto:replace-me@example.com)'),
  HTTP_TIMEOUT_MS: integer(20000, 500, 60000), HTTP_MAX_BYTES: integer(4000000, 10000, 10000000),
  HTTP_MAX_MARKUP_TAGS: integer(50000, 100, 200000),
  PER_STORE_BUDGET_MS: integer(120000, 1000, 180000), STORE_CONCURRENCY: integer(4, 1, 12),
  SOURCE_RETRY_WAIT_MS: integer(65000, 0, 120000),
  SITEMAP_MAX_SHARDS: integer(3, 1, 10), SITEMAP_CACHE_SECONDS: integer(21600, 300, 86400),
  MAX_PENDING_TASKS: integer(500, 24, 10000),
  MAX_PENDING_BATCHES: integer(4, 1, 20), BATCH_TTL_SECONDS: integer(7200, 300, 43200),
  MEMORY_SOFT_LIMIT_MB: integer(384, 64, 16384), MAX_LIVE_STREAMS: integer(16, 1, 100),
  HEAP_SOFT_LIMIT_MB: integer(192, 32, 8192),
  MAX_SOURCE_RESULT_BYTES: integer(32768, 4096, 262144), MAX_BATCH_SNAPSHOT_BYTES: integer(4000000, 64000, 16000000),
  DOMAIN_INTERVAL_MS: integer(2500, 1000, 60000), MAX_CANDIDATES_PER_STORE: integer(3, 1, 8),
  RESULT_CACHE_SECONDS: integer(600, 30, 86400), NO_MATCH_CACHE_SECONDS: integer(120, 10, 3600),
  JOB_TTL_SECONDS: integer(3600, 300, 86400),
  RATE_LIMIT_WINDOW_MS: integer(60000, 1000, 3600000), RATE_LIMIT_MAX: integer(30, 1, 1000),
  TRUST_PROXY: z.string().default('false').refine(v => v === 'false' || /^\d+$/.test(v), 'Use false or a trusted proxy hop count'),
  DEFAULT_STORE_IDS: z.string().default(''), ADMIN_API_KEY: z.string().default(''),
}).superRefine((env, ctx) => {
  if (env.REQUIRE_DATABASE && !env.DATABASE_URL) ctx.addIssue({code: 'custom', path: ['DATABASE_URL'], message: 'Required when REQUIRE_DATABASE=true'});
  if (env.REQUIRE_REDIS && !env.REDIS_URL) ctx.addIssue({code: 'custom', path: ['REDIS_URL'], message: 'Required when REQUIRE_REDIS=true'});
  if (env.SERVICE_ROLE !== 'standalone' && !env.REDIS_URL) ctx.addIssue({code: 'custom', path: ['REDIS_URL'], message: 'Separate API/worker processes require Redis'});
  for (const [key, protocols] of [['DATABASE_URL', ['postgres:', 'postgresql:']], ['REDIS_URL', ['redis:', 'rediss:']]] as const) {
    if (env[key]) { try { if (!protocols.includes(new URL(env[key]).protocol as never)) throw new Error(); }
      catch { ctx.addIssue({code: 'custom', path: [key], message: 'Invalid connection URL/protocol'}); } }
  }
});
export function readConfig(input: NodeJS.ProcessEnv = process.env) {
  const result = schema.safeParse(input);
  if (!result.success) throw new Error(`Configuration error: ${result.error.issues.map(i => `${i.path.join('.')}: ${i.message}`).join('; ')}`);
  const env = result.data;
  return { ...env, origins: env.CORS_ORIGINS.split(',').map(s => s.trim()).filter(Boolean),
    defaultStores: env.DEFAULT_STORE_IDS.split(',').map(s => s.trim()).filter(Boolean),
    trustProxy: env.TRUST_PROXY === 'false' ? false : Number(env.TRUST_PROXY),
  };
}
export type Config = ReturnType<typeof readConfig>;
