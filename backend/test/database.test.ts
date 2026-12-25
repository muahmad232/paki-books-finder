import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { readConfig } from '../src/config.js';
import { databasePool } from '../src/database.js';

test('migration and persistence SQL target pakistanbooks, not public or the former schema', async () => {
  const migration = await readFile(new URL('../migrations/001_initial.sql', import.meta.url), 'utf8');
  const database = await readFile(new URL('../src/database.ts', import.meta.url), 'utf8');
  assert.match(migration, /CREATE SCHEMA IF NOT EXISTS pakistanbooks;/);
  assert.doesNotMatch(`${migration}\n${database}`, /\b(?:public|booksearch)\./);
  const tables = [...migration.matchAll(/CREATE TABLE IF NOT EXISTS ([\w.]+)/g)].map(match => match[1]);
  assert.deepEqual(tables, ['pakistanbooks.schema_migrations', 'pakistanbooks.stores', 'pakistanbooks.listings', 'pakistanbooks.source_checks']);
});

test('Supabase clients trust the bundled CA without disabling hostname verification', async () => {
  const pool = databasePool(readConfig({ DATABASE_URL: 'postgresql://example:example@aws-0-test.pooler.supabase.com:5432/postgres?sslmode=no-verify', DATABASE_SSL: 'true' }))!;
  try {
    const ssl = pool.options.ssl as { rejectUnauthorized: boolean; ca: string };
    assert.equal(ssl.rejectUnauthorized, true);
    assert.match(ssl.ca, /BEGIN CERTIFICATE/);
    assert.doesNotMatch(pool.options.connectionString!, /sslmode=/);
    assert.equal(pool.options.options, '-c search_path=pg_catalog,pakistanbooks');
  } finally { await pool.end(); }
});
