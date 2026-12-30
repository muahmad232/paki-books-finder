import { test, mock } from 'node:test';
import assert from 'node:assert/strict';
import { readConfig } from '../src/config.js';
import { State } from '../src/state.js';
import { StoreHttp } from '../src/http.js';
import { storeById } from '../src/stores.js';
import { SourceError } from '../src/types.js';

const settings = () => ({ ...readConfig({ NODE_ENV: 'test' }), DOMAIN_INTERVAL_MS: 0 });

test('dense markup is rejected before DOM parsing even when the body fits its byte budget', async () => {
  const config = { ...settings(), HTTP_MAX_MARKUP_TAGS: 100 }, state = new State(config), http = new StoreHttp(config, state), store = storeById.get('bookcorner')!;
  const stub = mock.method(globalThis, 'fetch', async (input: string | URL | Request) => new Response(String(input).endsWith('/robots.txt') ? 'User-agent: *\nAllow: /' : '<div></div>'.repeat(101), { headers: { 'content-type': 'text/html' } }));
  try { await assert.rejects(http.html(store, `${store.origin}/book`, AbortSignal.timeout(5000)), (e: unknown) => e instanceof SourceError && e.status === 'unsupported' && e.message.includes('DOM size')); }
  finally { stub.mock.restore(); await state.close(); }
});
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

test('Daastan POST search sends only the fixed read-only action and still checks robots', async () => {
  const config = settings(), state = new State(config), http = new StoreHttp(config, state), store = storeById.get('daastan')!;
  const calls: { url: string; method?: string; body?: BodyInit | null }[] = [];
  const stub = mock.method(globalThis, 'fetch', async (input: string | URL | Request, init?: RequestInit) => {
    calls.push({ url: String(input), method: init?.method, body: init?.body });
    return new Response(String(input).endsWith('/robots.txt') ? 'User-agent: *\nAllow: /' : '<h3>Authors</h3><h3>Books</h3>', { headers: { 'content-type': 'text/html' } });
  });
  try {
    await http.postSearch(store, 'Dust & Light', AbortSignal.timeout(1000));
    assert.equal(calls.length, 2);
    assert.equal(calls[0]?.method, undefined);
    assert.equal(calls[1]?.url, `${store.origin}/bin/ajax.php`);
    assert.equal(calls[1]?.method, 'POST');
    assert.deepEqual(Object.fromEntries(new URLSearchParams(String(calls[1]?.body))), { action: 'search', q: 'Dust & Light' });
    await assert.rejects(http.postSearch(storeById.get('bookcorner')!, 'Dust', AbortSignal.timeout(1000)));
    assert.equal(calls.length, 2);
  } finally { stub.mock.restore(); await state.close(); }
});

test('robots-excluded POST searches never send the POST and redirects are never replayed', async () => {
  const store = storeById.get('daastan')!;
  for (const denied of [true, false]) {
    const state = new State(settings()), http = new StoreHttp(settings(), state);
    let calls = 0;
    const stub = mock.method(globalThis, 'fetch', async (input: string | URL | Request) => {
      calls++;
      return String(input).endsWith('/robots.txt')
        ? new Response(`User-agent: *\n${denied ? 'Disallow: /bin/' : 'Allow: /'}`, { headers: { 'content-type': 'text/plain' } })
        : new Response(null, { status: 307, headers: { location: '/checkout' } });
    });
    try {
      await assert.rejects(http.postSearch(store, 'Dust', AbortSignal.timeout(1000)), (error: unknown) => error instanceof SourceError && error.status === (denied ? 'robots_denied' : 'unsupported'));
      assert.equal(calls, denied ? 1 : 2);
    } finally { stub.mock.restore(); await state.close(); }
  }
});

test('advertised sitemaps reuse cached robots and reject cross-origin locations', async () => {
  const state = new State(settings()), http = new StoreHttp(settings(), state), store = storeById.get('gufhtugu')!;
  let calls = 0;
  const stub = mock.method(globalThis, 'fetch', async () => {
    calls++;
    return new Response(`User-agent: *\nAllow: /\nSitemap: ${store.origin}/sitemap_index.xml\nSitemap: https://other.example/map.xml`, { headers: { 'content-type': 'text/plain' } });
  });
  try {
    assert.deepEqual(await http.sitemaps(store, AbortSignal.timeout(1000)), [`${store.origin}/sitemap_index.xml`]);
    await http.sitemaps(store, AbortSignal.timeout(1000));
    assert.equal(calls, 1);
  } finally { stub.mock.restore(); await state.close(); }
});
