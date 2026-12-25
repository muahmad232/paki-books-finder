import { writeFile, mkdir } from 'node:fs/promises';
import { readConfig } from './config.js';
import { State } from './state.js';
import { StoreHttp } from './http.js';
import { searchStore } from './connectors.js';
import { storeById } from './stores.js';
import { SourceError } from './types.js';

const [id, ...words] = process.argv.slice(2), query = words.join(' ').trim();
const store = id ? storeById.get(id) : undefined;
if (!store?.enabled || query.length < 2) { console.error('Usage: npm run audit:store -- bookcorner "Atomic Habits" (enabled store ID required)'); process.exitCode = 1; }
else {
  const config = readConfig(), state = new State(config), started = Date.now();
  try {
    await state.connect();
    const offers = await searchStore(store, query, new StoreHttp(config, state), config);
    const result = { storeId: store.id, query, checkedAt: new Date().toISOString(), durationMs: Date.now() - started, status: offers.length ? 'matched' : 'no_match', offers };
    await mkdir('artifacts', { recursive: true }); await writeFile(`artifacts/audit-${store.id}.json`, JSON.stringify(result, null, 2));
    console.log(JSON.stringify(result, null, 2));
  } catch (error) { console.error(JSON.stringify({ storeId: store.id, status: error instanceof SourceError ? error.status : 'error',
    message: error instanceof SourceError ? error.message : 'Audit failed', retryAt: error instanceof SourceError ? error.retryAt : undefined })); process.exitCode = 1; }
  finally { await state.close(); }
}
