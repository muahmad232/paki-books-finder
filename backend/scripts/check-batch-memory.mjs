// Controlled local regression workload. No retailer, database or Redis requests.
// This is not a guarantee of the deployed Linux/cgroup RSS under real traffic.
import assert from 'node:assert/strict';
import { setImmediate as yieldTurn } from 'node:timers/promises';
import { pino } from 'pino';
import { readConfig } from '../dist/config.js';
import { State } from '../dist/state.js';
import { Database } from '../dist/database.js';
import { SearchService } from '../dist/search.js';
import { stores } from '../dist/stores.js';
import { parseListings } from '../dist/listings.js';

const config = readConfig({ NODE_ENV: 'test', LOG_LEVEL: 'silent', STORE_CONCURRENCY: '2', MAX_PENDING_TASKS: '120', HTTP_MAX_BYTES: '1000000', HTTP_MAX_MARKUP_TAGS: '20000', MEMORY_SOFT_LIMIT_MB: '384', HEAP_SOFT_LIMIT_MB: '192' });
const ids = stores.filter(store => store.enabled && !store.retired).map(store => store.id);
const queries = Array.from({ length: 20 }, (_, index) => `Memory workload book ${index}`);
// Dense markup plus a large text block exercise DOM allocation, not just HTTP buffers.
const markup = '<div class="padding"><span>Book catalogue</span></div>'.repeat(8000);
const html = `<main>${markup}${'x'.repeat(Math.max(0, 998000 - markup.length))}</main>`;
let peakRSS = process.memoryUsage().rss, peakHeap = 0, peakActive = 0, active = 0, calls = 0, maxWaiting = 0, pressureFailures = 0;
function sample() { const usage = process.memoryUsage(); peakRSS = Math.max(peakRSS, usage.rss); peakHeap = Math.max(peakHeap, usage.heapUsed); }
const sampler = setInterval(sample, 25);
const started = performance.now();
const service = new SearchService(config, new State(config), new Database(config), pino({ level: 'silent' }), async (store, query) => {
  calls++; active++; peakActive = Math.max(peakActive, active);
  try {
    await yieldTurn();
    const card = `<div class="product-item"><a class="card-title" href="/products/workload-${queries.indexOf(query)}">${query}</a><span class="price">Rs. 1,200</span></div>`;
    const body = html.replace('</main>', `${card}</main>`);
    assert.ok(Buffer.byteLength(body) <= config.HTTP_MAX_BYTES);
    assert.ok([...body.matchAll(/<[a-z][\w:-]*(?=[\s/>])/gi)].length <= config.HTTP_MAX_MARKUP_TAGS);
    const offers = parseListings(body, store, query, 3);
    sample(); await yieldTurn(); return offers;
  } finally { active--; }
});
await service.initialize();
try {
  const batch = await service.startBatch(queries, ids);
  let finished = false;
  for (let n = 0; n < 10000; n++) {
    await service.dispatchBatches();
    const stats = await service.queueStats(); maxWaiting = Math.max(maxWaiting, stats.waiting);
    assert.ok(stats.waiting <= config.MAX_PENDING_TASKS);
    const view = await service.getBatch(batch.id);
    if (!view) throw new Error('Batch unexpectedly expired');
    // Exercise the combined JSON response while the DOM workload is running.
    assert.ok(Buffer.byteLength(JSON.stringify(view)) <= config.MAX_BATCH_SNAPSHOT_BYTES);
    sample();
    if (view.state === 'completed') {
      pressureFailures = view.books.flatMap(book => book.snapshot.sources).filter(source => source.status === 'error').length;
      finished = true; break;
    }
    await new Promise(resolve => setTimeout(resolve, 5));
  }
  assert.ok(finished, 'Workload did not complete');
  const result = { workload: '20 books × all active stores, near-1 MB HTML DOM parsing, in-memory state, combined snapshots', sourceChecks: queries.length * ids.length, parserCalls: calls, peakActive, maxWaiting, peakRSSMiB: Math.round(peakRSS / 1048576), peakHeapMiB: Math.round(peakHeap / 1048576), softLimitMiB: config.MEMORY_SOFT_LIMIT_MB, heapSoftLimitMiB: config.HEAP_SOFT_LIMIT_MB, renderLimitMiB: 512, pressureFailures, seconds: Math.round((performance.now() - started) / 1000) };
  console.log(JSON.stringify(result, null, 2));
  assert.equal(calls, queries.length * ids.length, 'Every source must be exercised');
  assert.equal(pressureFailures, 0);
  assert.ok(peakRSS < config.MEMORY_SOFT_LIMIT_MB * 1048576, 'RSS crossed the soft limit');
  assert.ok(peakHeap < config.HEAP_SOFT_LIMIT_MB * 1048576, 'Heap crossed the soft limit');
  assert.equal(peakActive, 2);
} finally { clearInterval(sampler); await service.close(); }
