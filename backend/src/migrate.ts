import { readFile } from 'node:fs/promises';
import { readConfig } from './config.js';
import { databasePool } from './database.js';

const config = readConfig();
const pool = databasePool(config);
if (!pool) { console.error('Set DATABASE_URL in .env or your deployment secrets first.'); process.exitCode = 1; }
else {
  try {
    await pool.query(await readFile(new URL('../migrations/001_initial.sql', import.meta.url), 'utf8'));
    console.log('Database migration 001 applied to pakistanbooks only.');
  }
  catch (error) {
    const code = error && typeof error === 'object' && 'code' in error ? String(error.code) : 'UNKNOWN';
    let detail = error instanceof Error ? error.message : 'Unexpected migration error';
    const endpoint = new URL(config.DATABASE_URL);
    for (const secret of [config.DATABASE_URL, endpoint.password, decodeURIComponent(endpoint.password), endpoint.username, endpoint.hostname]) {
      if (secret) detail = detail.split(secret).join('[redacted]');
    }
    console.error(`Migration failed (${code}): ${detail.slice(0, 400)}. Credentials were redacted.`);
    process.exitCode = 1;
  }
  finally { await pool.end(); }
}
