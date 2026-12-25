import { randomUUID } from 'node:crypto';
import { readConfig } from './config.js';
import { databasePool } from './database.js';
import { State } from './state.js';

function failure(error: unknown) {
  const code = typeof error === 'object' && error && 'code' in error ? String(error.code) : 'UNKNOWN';
  const known: Record<string, string> = {
    EACCES: 'Network access was denied by the execution environment.',
    EPERM: 'Network access was denied by the execution environment.',
    ENOTFOUND: 'Database/cache hostname could not be resolved.',
    ENETUNREACH: 'Network unreachable; an IPv6-only database endpoint may require the session pooler.',
    ECONNREFUSED: 'Connection refused; check endpoint, port and provider network settings.',
    ETIMEDOUT: 'Connection timed out; check endpoint and network allowlists.',
    SELF_SIGNED_CERT_IN_CHAIN: 'TLS certificate chain needs the provider CA certificate; verification was not disabled.',
    UNABLE_TO_VERIFY_LEAF_SIGNATURE: 'TLS certificate chain could not be verified.',
    CERT_HAS_EXPIRED: 'TLS certificate has expired.',
    '28P01': 'PostgreSQL authentication failed; check database username/password.',
    '42501': 'PostgreSQL role lacks the requested privileges.',
  };
  const message = error instanceof Error ? error.message : '';
  const reason = known[code] ?? (/WRONGPASS|NOAUTH/i.test(message) ? 'Redis authentication failed.' : /timeout/i.test(message) ? 'Connection timed out.' : /NOPERM/i.test(message) ? 'Redis role lacks a required command permission.' : 'Connection check failed; credentials were not logged.');
  return { ok: false, code, reason };
}

const config = readConfig(), pool = databasePool(config), state = new State(config);
let failed = false;
try {
  if (!pool) { console.log(JSON.stringify({ service: 'supabase', ok: false, reason: 'DATABASE_URL is missing' })); failed = true; }
  else {
    try {
      const client = await pool.connect();
      try {
        const result = await client.query("SELECT EXISTS(SELECT 1 FROM pg_namespace WHERE nspname='pakistanbooks') AS schema_exists");
        const tables = await client.query("SELECT table_name FROM information_schema.tables WHERE table_schema='pakistanbooks' AND table_type='BASE TABLE' ORDER BY table_name");
        // pg_stat_ssl on a pooler describes the pooler-to-database leg, not this client.
        const stream = (client as unknown as { connection: { stream: { encrypted?: boolean; authorized?: boolean } } }).connection.stream;
        console.log(JSON.stringify({ service: 'supabase', ok: true, schema: 'pakistanbooks', schemaExists: result.rows[0].schema_exists,
          tls: stream.encrypted === true, certificateVerified: stream.authorized === true, tables: tables.rows.map(row => row.table_name) }));
      } finally { client.release(); }
    } catch (error) { console.log(JSON.stringify({ service: 'supabase', ...failure(error) })); failed = true; }
  }
  if (!state.redis) { console.log(JSON.stringify({ service: 'redis', ok: false, reason: 'REDIS_URL is missing' })); failed = true; }
  else {
    try {
      await state.connect();
      const key = `diagnostic:${randomUUID()}`, token = randomUUID();
      try {
        await state.put(key, { verified: true }, 30);
        if (!(await state.get<{ verified: boolean }>(key))?.verified) throw new Error('Read/write verification failed');
        if (!await state.claim(`${key}:lock`, token, 10000)) throw new Error('Redis lock verification failed');
        await state.release(`${key}:lock`, token);
        const memory = await state.redis.info('memory');
        const policy = memory.match(/^maxmemory_policy:(.+)$/m)?.[1]?.trim() ?? 'not_reported';
        console.log(JSON.stringify({ service: 'redis', ok: true, ping: await state.redis.ping(), readWrite: true, luaLocks: true,
          tls: new URL(config.REDIS_URL).protocol === 'rediss:', logicalDatabase: state.redis.options.db ?? 0, evictionPolicy: policy,
          queuePolicyCompatible: policy === 'noeviction' }));
      } finally { await state.redis.del(state.key(key), state.key(`${key}:lock`)); }
    } catch (error) { console.log(JSON.stringify({ service: 'redis', ...failure(error) })); failed = true; }
  }
} finally { await state.close(); await pool?.end(); }
process.exitCode = failed ? 1 : 0;
