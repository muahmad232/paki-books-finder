import { test } from 'node:test';
import assert from 'node:assert/strict';
import request from 'supertest';
import { pino } from 'pino';
import { createApp } from '../src/app.js';
import { readConfig } from '../src/config.js';
import { State } from '../src/state.js';
import { Database } from '../src/database.js';
import { SearchService } from '../src/search.js';
import { SourceError, type Offer } from '../src/types.js';
import { stores } from '../src/stores.js';

test('multi-book progress reads and catalog do not consume search creation allowance', async () => {
  const config = readConfig({ NODE_ENV: 'test', RATE_LIMIT_MAX: '2', LOG_LEVEL: 'silent' });
  const logger = pino({ level: 'silent' });
  const service = new SearchService(config, new State(config), new Database(config), logger);
  await service.initialize();
  const app = createApp(config, service, logger);
  try {
    for (let index = 0; index < 8; index++) assert.equal((await request(app).get('/api/v1/stores')).status, 200);
    assert.equal((await request(app).get('/api/v1/stores')).status, 429);
    // Invalid searches count too, but GET metadata cannot exhaust their quota.
    assert.equal((await request(app).post('/api/v1/searches').send({ query: 'a' })).status, 400);
    assert.equal((await request(app).get('/api/v1/search/?q=a')).status, 400);
    assert.equal((await request(app).get('/api/V1/SEARCH?q=a')).status, 429);
    assert.equal((await request(app).post('/api/v1/searches').send({ query: 'a' })).status, 429);
  } finally { await service.close(); }
});

test('HTTP API validates sources, streams results, caches and distinguishes failure from no match', async () => {
  const config = readConfig({ NODE_ENV: 'test', LOG_LEVEL: 'silent', DEFAULT_STORE_IDS: 'bookcorner', RATE_LIMIT_MAX: '1000' });
  const logger = pino({ level: 'silent' }); let calls = 0;
  const state = new State(config);
  const service = new SearchService(config, state, new Database(config), logger, async (store) => {
    calls++; await new Promise(resolve => setTimeout(resolve, 20));
    if (store.id === 'superbooks') throw new SourceError('rate_limited', 'Source cooling down');
    if (store.id === 'booksturner') return [];
    return [{ id: `${store.id}-1`, storeId: store.id, storeName: store.name, title: 'Atomic Habits', author: 'James Clear',
      url: `${store.origin}/book/test`, imageUrl: null, price: '1199.00', currency: 'PKR', isbn: null, language: 'en',
      binding: 'paperback', publisher: null, availability: 'in_stock', availabilityEvidence: 'Available',
      checkedAt: new Date().toISOString(), matchScore: 1, metadata: {} }] satisfies Offer[];
  });
  await service.initialize(); const app = createApp(config, service, logger);
  try {
    assert.equal((await request(app).get('/health/ready')).status, 200);
    const catalog = (await request(app).get('/api/v1/stores')).body;
    assert.equal(catalog.stores.length, stores.filter(store => !store.retired).length);
    assert.ok(!catalog.stores.some((store: { id: string }) => store.id === 'kitabmarkaz-com'));
    assert.ok(catalog.stores.every((store: { enabled: boolean }) => store.enabled));
    for (const id of ['ferozsons', 'paramount', 'booksvilla', 'saeedbookbank', 'darussalam', 'kitabmarkaz-com']) {
      assert.ok(!catalog.stores.some((store: { id: string }) => store.id === id));
      assert.ok(!catalog.defaultStoreIds.includes(id));
      assert.equal((await request(app).post('/api/v1/searches').send({ query: 'Atomic Habits', storeIds: [id] })).status, 400);
    }
    for (const id of ['kitabx', 'booktopia', 'studentstore', 'citibooks', 'linkshop', 'maktaba-danyal', 'jumhoori', 'uniquebooks', 'kitabistan', 'ilmibookhouse'])
      assert.equal(catalog.stores.find((store: { id: string; enabled: boolean }) => store.id === id)?.enabled, true);
    assert.equal((await request(app).post('/api/v1/searches').send({ query: 'a' })).status, 400);
    assert.equal((await request(app).post('/api/v1/searches').send({ query: 'Atomic Habits', storeIds: ['darussalam'] })).status, 400);
    assert.equal((await request(app).post('/api/v1/searches').send({ query: 'Atomic Habits', storeIds: ['kitabmarkaz-com'] })).status, 400);
    assert.equal((await request(app).post('/api/v1/searches').send({ query: 'Atomic Habits', refresh: true })).status, 403);
    const input = { query: 'Atomic Habits', storeIds: ['bookcorner', 'superbooks', 'booksturner'] };
    const start = await request(app).post('/api/v1/searches').send(input); assert.equal(start.status, 202);
    const duplicate = await request(app).post('/api/v1/searches').send(input); assert.equal(duplicate.body.id, start.body.id);
    const stream = await request(app).get(start.body.links.events);
    assert.equal(stream.status, 200); assert.match(stream.text, /event: complete/);
    const result = await request(app).get(start.body.links.results);
    assert.equal(result.body.state, 'completed'); assert.equal(result.body.offers.length, 1);
    assert.equal(result.body.progress.successful, 2); assert.equal(result.body.progress.failed, 1);
    assert.equal(result.body.sources.find((s: {storeId: string}) => s.storeId === 'booksturner').status, 'no_match');
    const second = await request(app).post('/api/v1/searches').send({ query: 'Atomic Habits', storeIds: ['bookcorner'] });
    const cached = await request(app).get(second.body.links.events); assert.match(cached.text, /"cached":true/);
    assert.equal(calls, 3);
    assert.equal((await request(app).get('/api/v1/searches/bad-id')).status, 400);
    assert.equal((await request(app).get('/api/v1/searches/00000000-0000-4000-8000-000000000000')).status, 404);
    assert.equal((await request(app).post('/api/v1/searches').set('Content-Type', 'application/json').send('{bad')).status, 400);
  } finally { await service.close(); }
});
test('state updates do not lose concurrent source results or change empty arrays to objects', async () => {
  const config = readConfig({ NODE_ENV: 'test' }), state = new State(config);
  try {
    await state.put('job:test', { id: 'test', state: 'running', sources: ['a', 'b'].map(storeId => ({ storeId, status: 'pending', offers: [] })) }, 300);
    await Promise.all(['a', 'b'].map(storeId => state.finish('test', { storeId, status: 'no_match', offers: [], durationMs: 0, checkedAt: new Date().toISOString(), cached: false })));
    const result = await state.get<{state: string; sources: {offers: unknown[]}[]}>('job:test');
    assert.equal(result?.state, 'completed'); assert.ok(result?.sources.every(s => Array.isArray(s.offers)));
    assert.equal(await state.claim('lock', 'a', 1000), true); assert.equal(await state.claim('lock', 'b', 1000), false);
    await state.release('lock', 'wrong'); assert.equal(await state.claim('lock', 'b', 1000), false);
  } finally { await state.close(); }
});
