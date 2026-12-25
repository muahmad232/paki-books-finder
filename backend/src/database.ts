import pg from 'pg';
import { readFileSync } from 'node:fs';
import type { Config } from './config.js';
import { stores } from './stores.js';
import type { SourceResult } from './types.js';

export function databasePool(config: Config): pg.Pool | null {
  if (!config.DATABASE_URL) return null;
  const url = new URL(config.DATABASE_URL);
  const isSupabase = url.hostname.endsWith('.supabase.co') || url.hostname.endsWith('.pooler.supabase.com');
  const ca = config.DATABASE_SSL && (config.DATABASE_SSL_CA_FILE || isSupabase)
    ? readFileSync(config.DATABASE_SSL_CA_FILE || new URL('../certs/supabase-root-2021.crt', import.meta.url), 'utf8') : undefined;
  // Connection-string SSL flags must not replace the verified TLS configuration.
  if (config.DATABASE_SSL) for (const parameter of ['sslmode', 'ssl', 'sslrootcert']) url.searchParams.delete(parameter);
  return new pg.Pool({ connectionString: url.href,
    max: config.DATABASE_POOL_MAX, connectionTimeoutMillis: 5000, idleTimeoutMillis: 30000,
    application_name: 'pakistanbooks-backend', options: '-c search_path=pg_catalog,pakistanbooks',
    statement_timeout: 10000, ssl: config.DATABASE_SSL ? { rejectUnauthorized: true, ca } : undefined,
  });
}
export class Database {
  readonly pool: pg.Pool | null;
  constructor(private config: Config) { this.pool = databasePool(config); this.pool?.on('error', () => {}); }
  async initialize() {
    if (!this.pool) return;
    const schema = await this.pool.query("SELECT to_regclass('pakistanbooks.schema_migrations') AS name");
    if (!schema.rows[0]?.name) throw new Error('Database schema missing: run npm run db:migrate before starting');
    for (const store of stores) await this.pool.query(`INSERT INTO pakistanbooks.stores(id,name,origin,connector,enabled,verification,note)
      VALUES($1,$2,$3,$4,$5,$6,$7) ON CONFLICT(id) DO UPDATE SET name=EXCLUDED.name,origin=EXCLUDED.origin,
      connector=EXCLUDED.connector,enabled=EXCLUDED.enabled,verification=EXCLUDED.verification,note=EXCLUDED.note,updated_at=now()`,
    [store.id, store.name, store.origin, store.connector, store.enabled, store.verification, store.note]);
    await this.pool.query('DELETE FROM pakistanbooks.source_checks WHERE checked_at < now() - ($1::integer * interval \'1 day\')', [this.config.CHECK_RETENTION_DAYS]);
  }
  async record(searchId: string, query: string, result: SourceResult) {
    if (!this.pool || result.cached) return;
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      for (const o of result.offers) await client.query(`INSERT INTO pakistanbooks.listings
        (id,store_id,url,title,author,isbn,language,binding,publisher,image_url,price,currency,availability,availability_evidence,checked_at,metadata)
        VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16)
        ON CONFLICT(id) DO UPDATE SET title=EXCLUDED.title,author=EXCLUDED.author,isbn=EXCLUDED.isbn,
        language=EXCLUDED.language,binding=EXCLUDED.binding,publisher=EXCLUDED.publisher,image_url=EXCLUDED.image_url,
        price=EXCLUDED.price,currency=EXCLUDED.currency,availability=EXCLUDED.availability,
        availability_evidence=EXCLUDED.availability_evidence,checked_at=EXCLUDED.checked_at,metadata=EXCLUDED.metadata
        WHERE pakistanbooks.listings.checked_at <= EXCLUDED.checked_at`,
      [o.id,o.storeId,o.url,o.title,o.author,o.isbn,o.language,o.binding,o.publisher,o.imageUrl,o.price,o.currency,o.availability,o.availabilityEvidence,o.checkedAt,JSON.stringify(o.metadata)]);
      await client.query(`INSERT INTO pakistanbooks.source_checks(search_id,store_id,query,status,duration_ms,result_count,checked_at,message)
        VALUES($1,$2,$3,$4,$5,$6,$7,$8) ON CONFLICT(search_id,store_id) DO NOTHING`,
      [searchId,result.storeId,query,result.status,result.durationMs,result.offers.length,result.checkedAt,result.message ?? null]);
      await client.query('COMMIT');
    } catch (error) { await client.query('ROLLBACK'); throw error; } finally { client.release(); }
  }
  async healthy() { if (!this.pool) return true; await this.pool.query('SELECT 1'); return true; }
  async close() { await this.pool?.end(); }
}
