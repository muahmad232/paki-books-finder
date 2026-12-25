import { randomUUID } from 'node:crypto';
import { setTimeout as wait } from 'node:timers/promises';
import { Redis } from 'ioredis';
import { pino } from 'pino';
import { readConfig } from './config.js';
import { Database } from './database.js';
import { State } from './state.js';
import { SearchService } from './search.js';
import { digest } from './normalize.js';
import type { Offer } from './types.js';

const original = readConfig();
if (!original.DATABASE_URL || !original.REDIS_URL) {
  console.error('DATABASE_URL and REDIS_URL are required for the integration check.'); process.exitCode = 1;
} else {
  const marker = randomUUID(), prefix = `${original.REDIS_PREFIX}-verify-${marker}`;
  const config = { ...original, REDIS_PREFIX: prefix, SERVICE_ROLE: 'standalone' as const, defaultStores: ['bookcorner'] };
  const database = new Database(config), state = new State(config), listingId = digest(marker);
  const service = new SearchService(config, state, database, pino({ level: 'silent' }), async store => [{
    id: listingId, storeId: store.id, storeName: store.name, title: 'Infrastructure verification', author: null,
    url: `${store.origin}/book/infrastructure-verification-${marker}`, imageUrl: null, price: '1.00', currency: 'PKR',
    isbn: null, language: null, binding: null, publisher: null, availability: 'in_stock',
    availabilityEvidence: 'Synthetic integration check, not a real retailer listing', checkedAt: new Date().toISOString(),
    matchScore: 1, metadata: { diagnostic: true },
  } satisfies Offer]);
  let jobId: string | undefined;
  try {
    await service.initialize();
    const { job } = await service.start({ query: 'Infrastructure verification', storeIds: ['bookcorner'], availability: 'all', refresh: true });
    jobId = job.id;
    const deadline = Date.now() + 30000;
    let result = await service.get(job.id);
    while (result?.state !== 'completed' && Date.now() < deadline) { await wait(200); result = await service.get(job.id); }
    if (result?.state !== 'completed' || result.sources[0]?.status !== 'matched' || result.sources[0].offers.length !== 1) throw new Error('Queue round trip failed');
    const persisted = await database.pool!.query('SELECT (SELECT count(*)::integer FROM pakistanbooks.listings WHERE id=$1) AS listings, (SELECT count(*)::integer FROM pakistanbooks.source_checks WHERE search_id=$2) AS checks', [listingId, job.id]);
    if (persisted.rows[0].listings !== 1 || persisted.rows[0].checks !== 1) throw new Error('Persistence round trip failed');
    console.log(JSON.stringify({ queueRoundTrip: true, redisResultState: true, databaseListingWrite: true, databaseCheckWrite: true, schema: 'pakistanbooks', retailerTraffic: false }));
  } catch {
    console.error('Infrastructure integration check failed. Connection credentials were not logged.'); process.exitCode = 1;
  } finally {
    try {
      if (jobId) await database.pool?.query('DELETE FROM pakistanbooks.source_checks WHERE search_id=$1', [jobId]);
      await database.pool?.query('DELETE FROM pakistanbooks.listings WHERE id=$1', [listingId]);
    } catch { console.error('Could not remove temporary database verification records.'); process.exitCode = 1; }
    await service.close();
    const cleanup = new Redis(config.REDIS_URL, { lazyConnect: true, maxRetriesPerRequest: 1, connectTimeout: 5000, retryStrategy: () => null });
    cleanup.on('error', () => {});
    try {
      await cleanup.connect(); let cursor = '0';
      do { const scan = await cleanup.scan(cursor, 'MATCH', `${prefix}*`, 'COUNT', 100); cursor = scan[0]; if (scan[1].length) await cleanup.del(...scan[1]); } while (cursor !== '0');
      console.log('Temporary integration-check records and namespaced Redis keys cleaned up.');
    } catch { console.error('Temporary Redis verification keys could not all be removed.'); process.exitCode = 1; }
    finally { cleanup.disconnect(); }
  }
}
