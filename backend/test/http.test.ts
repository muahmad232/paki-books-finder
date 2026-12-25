import { test, mock } from 'node:test';
import assert from 'node:assert/strict';
import { readConfig } from '../src/config.js';
import { State } from '../src/state.js';
import { StoreHttp } from '../src/http.js';
import { storeById } from '../src/stores.js';
import { SourceError } from '../src/types.js';

const settings = () => ({ ...readConfig({ NODE_ENV: 'test' }), DOMAIN_INTERVAL_MS: 0 });
test('HTTP 429 records cooldown and suppresses subsequent requests', async () => {
  const config = settings(), state = new State(config), http = new StoreHttp(config, state), store = storeById.get('bookcorner')!;
  let calls = 0;
  const stub = mock.method(globalThis, 'fetch', async (input: string | URL | Request) => {
    calls++;
    return String(input).endsWith('/robots.txt') ? new Response('User-agent: *\nAllow: /', { headers: { 'content-type': 'text/plain' } }) :
      new Response('Slow down', { status: 429, headers: { 'retry-after': '120' } });
  });
  try {
    const start = Date.now();
    await assert.rejects(http.html(store, `${store.origin}/search/book_title/a/`, AbortSignal.timeout(5000)), (e: unknown) =>
      e instanceof SourceError && e.status === 'rate_limited' && Date.parse(e.retryAt!) >= start + 119000);
    await assert.rejects(http.html(store, `${store.origin}/search/book_title/b/`, AbortSignal.timeout(5000)), (e: unknown) => e instanceof SourceError && e.status === 'rate_limited');
    assert.equal(calls, 2);
  } finally { stub.mock.restore(); await state.close(); }
});
test('robots denial prevents a search request and off-origin URLs never fetch', async () => {
  const config = settings(), state = new State(config), http = new StoreHttp(config, state), store = storeById.get('bookcorner')!;
  let calls = 0;
  const stub = mock.method(globalThis, 'fetch', async () => {
    calls++; return new Response('User-agent: *\nDisallow: /search', { headers: { 'content-type': 'text/plain' } });
  });
  try {
    await assert.rejects(http.html(store, `${store.origin}/search/book_title/a/`, AbortSignal.timeout(5000)), (e: unknown) => e instanceof SourceError && e.status === 'robots_denied');
    assert.equal(calls, 1);
    await assert.rejects(http.html(store, 'http://127.0.0.1:1234/secret', AbortSignal.timeout(5000)));
    assert.equal(calls, 1);
  } finally { stub.mock.restore(); await state.close(); }
});
test('response byte limits are enforced on streamed data', async () => {
  const config = { ...settings(), HTTP_MAX_BYTES: 20 }, state = new State(config), http = new StoreHttp(config, state), store = storeById.get('bookcorner')!;
  await state.put(`robots:${store.id}`, { rules: [], delay: 0 }, 300);
  const stub = mock.method(globalThis, 'fetch', async () => new Response('x'.repeat(30), { headers: { 'content-type': 'text/html' } }));
  try {
    await assert.rejects(http.html(store, `${store.origin}/book/a`, AbortSignal.timeout(5000)), (e: unknown) => e instanceof SourceError && e.status === 'unsupported');
  } finally { stub.mock.restore(); await state.close(); }
});
test('same-host HTTP canonical redirects are upgraded without fetching plaintext', async () => {
  const config = settings(), state = new State(config), http = new StoreHttp(config, state), store = storeById.get('bookcorner')!;
  await state.put(`robots:${store.id}`, { rules: [], delay: 0 }, 300);
  const requested: string[] = [];
  const stub = mock.method(globalThis, 'fetch', async (input: string | URL | Request) => {
    requested.push(String(input));
    return requested.length === 1 ? new Response(null, { status: 301, headers: { location: 'http://bookcorner.shop/search/title' } }) :
      new Response('<h1>Results</h1>', { headers: { 'content-type': 'text/html' } });
  });
  try {
    assert.match(await http.html(store, `${store.origin}/search/title/`, AbortSignal.timeout(5000)), /Results/);
    assert.deepEqual(requested, [`${store.origin}/search/title/`, `${store.origin}/search/title`]);
  } finally { stub.mock.restore(); await state.close(); }
});
