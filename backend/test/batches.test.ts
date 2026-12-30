import { test } from 'node:test';
import assert from 'node:assert/strict';
import request from 'supertest';
import { pino } from 'pino';
import { createApp } from '../src/app.js';
import { readConfig } from '../src/config.js';
import { Resources } from '../src/resources.js';
import { State } from '../src/state.js';
import { Database } from '../src/database.js';
import { SearchService, type Runner } from '../src/search.js';
import { stores } from '../src/stores.js';
import type { BatchJob } from '../src/types.js';
import { baseOffer } from '../src/listings.js';
import { once } from 'node:events';

const logger = pino({ level: 'silent' });
test('resource backpressure protects both total RSS and V8 heap headroom', () => {
  const config = readConfig({ NODE_ENV: 'test' });
  assert.equal(new Resources(config, () => 200 * 1048576, () => 100 * 1048576).pressured, false);
  assert.equal(new Resources(config, () => 400 * 1048576, () => 100 * 1048576).pressured, true);
  assert.equal(new Resources(config, () => 250 * 1048576, () => 193 * 1048576).pressured, true);
});
function setup(runner: Runner = async () => [], extra = {}, sample?: () => number) {
  const config = readConfig({ NODE_ENV: 'test', STORE_CONCURRENCY: '2', MAX_PENDING_TASKS: '24', LOG_LEVEL: 'silent', ...extra });
  const state = new State(config), resources = new Resources(config, sample);
  const service = new SearchService(config, state, new Database(config), logger, runner, resources);
  return { config, state, service, app: createApp(config, service, logger) };
}
async function until(predicate: () => Promise<boolean>) {
  for (let n = 0; n < 300; n++) { if (await predicate()) return; await new Promise(resolve => setTimeout(resolve, 5)); }
  assert.fail('Condition did not become true');
}
test('all 20 books are accepted as one batch; 600 checks are fed through a 24-task queue with only two active', async () => {
  let release!: () => void, active = 0, peak = 0, called = 0;
  const gate = new Promise<void>(resolve => { release = resolve; });
  const { service, state } = setup(async () => { called++; active++; peak = Math.max(peak, active); await gate; active--; return []; });
  await service.initialize();
  try {
    const ids = stores.filter(store => store.enabled && !store.retired).map(store => store.id);
    const batch = await service.startBatch(Array.from({ length: 20 }, (_, n) => `Book ${n}`), ids);
    assert.equal(batch.books.length, 20);
    for (let n = 0; n < 5; n++) { await service.dispatchBatches(); assert.ok((await service.queueStats()).waiting <= 24); }
    assert.equal(peak, 2);
    assert.ok((await state.get<BatchJob>(`batch:${batch.id}`))!.cursor < 600);
    release();
    await until(async () => { await service.dispatchBatches(); assert.ok((await service.queueStats()).waiting <= 24); return (await service.getBatch(batch.id))?.state === 'completed'; });
    assert.equal(called, 20 * ids.length);
    assert.equal(peak, 2);
  } finally { release(); await service.close(); }
});
test('concurrent single searches cannot race beyond queue capacity', async () => {
  let release!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  const { service } = setup(async () => { await gate; return []; }); await service.initialize();
  try {
    const ids = service.defaultStoreIds.slice(0, 7);
    const results = await Promise.allSettled(Array.from({ length: 20 }, (_, n) => service.start({ query: `Book ${n}`, storeIds: ids, availability: 'all', refresh: false })));
    assert.ok(results.some(result => result.status === 'rejected'));
    assert.ok((await service.queueStats()).waiting <= 24);
    assert.ok((await service.queueStats()).active <= 2);
  } finally { release(); await service.close(); }
});
test('batch admission, dispatch and source-result bounds respect memory pressure without reporting no match', async () => {
  let rss = 64 * 1048576;
  const { service, state } = setup(async () => [], {}, () => rss); await service.initialize();
  try {
    const batch = await service.startBatch(['First book', 'Second book'], service.defaultStoreIds);
    await until(async () => (await state.get<BatchJob>(`batch:${batch.id}`))!.cursor > 0);
    rss = 400 * 1048576;
    const cursor = (await state.get<BatchJob>(`batch:${batch.id}`))!.cursor;
    await service.dispatchBatches();
    assert.equal((await state.get<BatchJob>(`batch:${batch.id}`))!.cursor, cursor);
    await assert.rejects(service.startBatch(['New first', 'New second'], []), /memory pressure/);
    rss = 64 * 1048576;
    await until(async () => { await service.dispatchBatches(); return (await service.getBatch(batch.id))?.state === 'completed'; });
  } finally { await service.close(); }
  const large = setup(async store => [{ id: 'large', storeId: store.id, storeName: store.name, title: 'x'.repeat(40000) } as never]);
  await large.service.initialize();
  try {
    const job = await large.service.start({ query: 'Large book', storeIds: ['bookcorner'], availability: 'all', refresh: false });
    await until(async () => (await large.service.get(job.job.id))?.state === 'completed');
    assert.equal((await large.service.get(job.job.id))?.sources[0]?.status, 'unsupported');
  } finally { await large.service.close(); }
});
test('batch API validates titles and stores and exposes one snapshot and one SSE endpoint', async () => {
  const { app, service } = setup(); await service.initialize();
  try {
    for (const body of [{ queries: ['one'] }, { queries: ['same', ' SAME '] }, { queries: ['one', 'two'], storeIds: ['not-a-store'] }, { queries: Array(21).fill('one') }])
      assert.equal((await request(app).post('/api/v1/batches').send(body)).status, 400);
    const response = await request(app).post('/api/v1/batches').send({ queries: ['First book', 'Second book', 'Third book'], storeIds: ['bookcorner'] });
    assert.equal(response.status, 202); assert.equal(response.body.books.length, 3);
    const location = response.headers.location;
    assert.equal((await request(app).get(location)).status, 200);
    const stream = await request(app).get(`${location}/events`);
    assert.equal(stream.status, 200); assert.match(stream.text, /event: complete/);
    assert.equal((await request(app).get('/api/v1/batches/invalid')).status, 400);
    assert.equal((await request(app).get('/api/v1/batches/00000000-0000-4000-8000-000000000000')).status, 404);
  } finally { await service.close(); }
});
test('too many pending batches are rejected, identical running lists reuse an accepted batch', async () => {
  let rss = 64 * 1048576;
  const { service } = setup(async () => [], { MAX_PENDING_BATCHES: '1' }, () => rss); await service.initialize();
  try {
    const first = await service.startBatch(['First', 'Second'], []);
    rss = 400 * 1048576; // Keep dispatcher from consuming the registry in this test.
    await new Promise(resolve => setTimeout(resolve, 10)); rss = 64 * 1048576;
    const duplicate = await service.startBatch(['First', 'Second'], []);
    assert.equal(duplicate.id, first.id);
    await assert.rejects(service.startBatch(['Third', 'Fourth'], []), /capacity/);
  } finally { await service.close(); }
});

test('large batch snapshots return 413 instead of allocating unbounded responses', async () => {
  const { service, app } = setup(async (store, query) => [{ ...baseOffer(store, `${store.origin}/book`, query), metadata: { padding: 'x'.repeat(4000) } }], { MAX_BATCH_SNAPSHOT_BYTES: '64000' });
  await service.initialize();
  try {
    const accepted = await request(app).post('/api/v1/batches').send({ queries: Array.from({ length: 20 }, (_, n) => `Book ${n}`), storeIds: ['bookcorner'] });
    assert.equal(accepted.status, 202);
    await until(async () => { await service.dispatchBatches(); const stats = await service.queueStats(); return stats.active === 0 && stats.waiting === 0; });
    const response = await request(app).get(accepted.headers.location);
    assert.equal(response.status, 413); assert.equal(response.body.error.code, 'RESULT_TOO_LARGE');
  } finally { await service.close(); }
});

test('batch and single-book SSE share a bounded connection allowance', async () => {
  let release!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  const { service, app } = setup(async () => { await gate; return []; }, { MAX_LIVE_STREAMS: '1' });
  await service.initialize();
  const server = app.listen(0, '127.0.0.1'); await once(server, 'listening');
  const address = server.address(); assert.ok(address && typeof address !== 'string');
  const origin = `http://127.0.0.1:${address.port}`, controller = new AbortController();
  try {
    const batch = await service.startBatch(['First book', 'Second book'], ['bookcorner']);
    const single = await service.start({ query: 'Third book', storeIds: ['liberty'], availability: 'all', refresh: false });
    const first = await fetch(`${origin}/api/v1/batches/${batch.id}/events`, { signal: controller.signal });
    assert.equal(first.status, 200);
    const second = await fetch(`${origin}/api/v1/searches/${single.job.id}/events`);
    assert.equal(second.status, 503); await second.body?.cancel();
    controller.abort();
  } finally { controller.abort(); release(); server.closeAllConnections(); await new Promise<void>(resolve => server.close(() => resolve())); await service.close(); }
});
