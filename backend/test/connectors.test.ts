import { test } from 'node:test';
import assert from 'node:assert/strict';
import { pino } from 'pino';
import { parseListings, parseReadings } from '../src/listings.js';
import { searchStore, READINGS_DATA_ORIGIN } from '../src/connectors.js';
import { StoreHttp } from '../src/http.js';
import { readConfig } from '../src/config.js';
import { State } from '../src/state.js';
import { Database } from '../src/database.js';
import { SearchService } from '../src/search.js';
import { storeById } from '../src/stores.js';
import { SourceError } from '../src/types.js';

const config = readConfig({ NODE_ENV: 'test', SOURCE_RETRY_WAIT_MS: '0' });
const liberty = storeById.get('liberty')!;
function card(available: boolean) {
  const product = {
    variants: [{ id: 1, available, sku: '9781847941831', price: 449550 }],
  };
  return `<main><div class="product-item" data-json-product='${JSON.stringify(product)}'><a class="card-title" href="/products/atomic-habits">Atomic Habits</a><span class="card-vendor">Vendor: James Clear</span><div class="price">Rs.4,495.50</div></div></main>`;
}
test('Shopify search cards preserve exact stock, subunit prices and ISBN without detail fetches', async () => {
  const calls: string[] = [];
  const http = {
    html: async (_store: unknown, url: string) => {
      calls.push(url);
      if (!url.includes('/search?')) throw new Error('Unexpected detail fetch');
      return card(true);
    },
  } as unknown as StoreHttp;
  const result = await searchStore(liberty, 'Atomic Habits', http, config);
  assert.equal(calls.length, 1);
  assert.equal(result[0]?.availability, 'in_stock');
  assert.equal(result[0]?.price, '4495.50');
  assert.equal(result[0]?.isbn, '9781847941831');
  assert.equal(result[0]?.author, 'James Clear');
  assert.match(result[0]!.url, /variant=1$/);
  assert.equal(
    parseListings(card(false), liberty, 'Atomic Habits', 3)[0]?.availability,
    'out_of_stock',
  );
});
test('cards do not infer stock from a generic button or a neighbouring available product', () => {
  const html = `<main><div class="product-item"><a class="card-title" href="/products/atomic-habits">Atomic Habits</a><a>Add to cart</a></div><div class="product-item instock"><a class="card-title" href="/products/other">Another Book</a></div></main>`;
  const result = parseListings(html, liberty, 'Atomic Habits', 3);
  assert.equal(result.length, 1);
  assert.equal(result[0]?.availability, 'unknown');
});
test('a failed product enrichment cannot erase a matching search card', async () => {
  const html =
    '<main><div class="product-item"><a class="card-title" href="/products/atomic-habits">Atomic Habits</a><div class="price">Rs.500</div></div></main>';
  const http = {
    html: async (_store: unknown, url: string) => {
      if (url.includes('/search?')) return html;
      throw new SourceError('rate_limited', 'Detail busy');
    },
  } as unknown as StoreHttp;
  const result = await searchStore(liberty, 'Atomic Habits', http, config);
  assert.equal(result.length, 1);
  assert.equal(result[0]?.availability, 'unknown');
  assert.equal(result[0]?.price, '500.00');
});
test('a later candidate failure cannot erase an earlier verified product', async () => {
  const store = storeById.get('bookcorner')!;
  const http = {
    html: async (_store: unknown, url: string) => {
      if (url.includes('/search/'))
        return '<main><a href="/book/atomic-habits">Atomic Habits</a><a href="/book/atomic-habits-two">Atomic Habits 2</a></main>';
      if (url.endsWith('-two'))
        throw new SourceError('rate_limited', 'Detail busy');
      return '<h1>Atomic Habits</h1><p>Author: James Clear PKR: 800/- Available ADD TO CART Binding: paperback</p>';
    },
  } as unknown as StoreHttp;
  const result = await searchStore(store, 'Atomic Habits', http, config);
  assert.equal(result.length, 1);
  assert.equal(result[0]?.availability, 'in_stock');
});
test('Readings uses only the public catalogue endpoint and never fetches web /search', async () => {
  const store = storeById.get('readings')!;
  const data = {
    books: [
      {
        Book_Id: 1393401,
        BOOK_TITLE: 'Atomic Habits',
        picname: '9781847941831',
        authorName: 'James Clear',
        PAK_PRICE: '4295',
        PRICE: '18.99',
        currency: '£',
        availabilityStatus: 'In Stock',
      },
    ],
  };
  const calls: string[] = [];
  const http = {
    json: async (s: { origin: string }, url: string) => {
      assert.equal(s.origin, READINGS_DATA_ORIGIN);
      calls.push(url);
      return data;
    },
  } as unknown as StoreHttp;
  const offers = await searchStore(store, 'Atomic Habits', http, config);
  assert.equal(store.enabled, true);
  assert.equal(calls.length, 1);
  assert.match(calls[0]!, /\/api\/search\?keyword=/);
  assert.equal(offers[0]?.url, 'https://readings.com.pk/book/1393401');
  assert.equal(offers[0]?.currency, 'PKR');
  assert.equal(offers[0]?.price, '4295.00');
  assert.equal(offers[0]?.metadata.priceKind, 'list');
  assert.equal(offers[0]?.availability, 'in_stock');
  assert.equal(offers[0]?.isbn, '9781847941831');
  assert.equal(
    parseReadings(
      { books: [{ ...data.books[0], availabilityStatus: 'On Demand' }] },
      store,
      'Atomic Habits',
    )[0]?.availability,
    'backorder',
  );
});
test('robots-excluded search can use allowed sitemap discovery; a partial index miss is not no-match', async () => {
  // Exercise the sitemap strategy independently of the source's live suspension.
  const store = { ...storeById.get('paramount')!, enabled: true };
  const seen: string[] = [];
  const http = {
    memo: async (_key: string, _ttl: number, load: () => Promise<unknown>) =>
      load(),
    html: async (_store: unknown, url: string) => {
      seen.push(url);
      if (url.endsWith('/'))
        return '<form action="/search"><input name="q" type="search"></form>';
      if (url.includes('/search?'))
        throw new SourceError('robots_denied', 'Search disallowed');
      if (url.endsWith('sitemap.xml'))
        return '<urlset><url><loc>https://paramountbooks.com.pk/products/atomic-habits</loc></url></urlset>';
      return '<h1>Atomic Habits</h1><script type="application/ld+json">{"@type":"Product","name":"Atomic Habits","offers":{"price":"1200","priceCurrency":"PKR","availability":"https://schema.org/InStock"}}</script>';
    },
  } as unknown as StoreHttp;
  assert.equal(
    (await searchStore(store, 'Atomic Habits', http, config))[0]?.availability,
    'in_stock',
  );
  await assert.rejects(
    searchStore(store, 'Unfindable book', http, config),
    (error: unknown) =>
      error instanceof SourceError && error.status === 'unsupported',
  );
  assert.ok(seen.some((url) => url.endsWith('sitemap.xml')));
});
test('fast sources are scheduled before slower experimental sources', async () => {
  const c = readConfig({ NODE_ENV: 'test', STORE_CONCURRENCY: '1' }),
    state = new State(c),
    seen: string[] = [];
  const service = new SearchService(
    c,
    state,
    new Database(c),
    pino({ level: 'silent' }),
    async (store) => {
      seen.push(store.id);
      return [];
    },
  );
  await service.initialize();
  try {
    const { job } = await service.start({
      query: 'Atomic Habits',
      storeIds: ['booksturner', 'readings', 'bookcorner'],
      availability: 'all',
      refresh: false,
    });
    for (
      let i = 0;
      i < 50 && (await service.get(job.id))?.state !== 'completed';
      i++
    )
      await new Promise((resolve) => setTimeout(resolve, 10));
    assert.deepEqual(seen, ['bookcorner', 'readings', 'booksturner']);
  } finally {
    await service.close();
  }
});

test('result visibility does not wait for database bookkeeping', async () => {
  const c = readConfig({ NODE_ENV: 'test' }),
    state = new State(c);
  let release!: () => void;
  const blocked = new Promise<void>((resolve) => {
    release = resolve;
  });
  const database = {
    initialize: async () => {},
    record: () => blocked,
    close: async () => {},
  } as unknown as Database;
  const service = new SearchService(
    c,
    state,
    database,
    pino({ level: 'silent' }),
    async () => [],
  );
  await service.initialize();
  try {
    const { job } = await service.start({
      query: 'Atomic Habits',
      storeIds: ['bookcorner'],
      availability: 'all',
      refresh: false,
    });
    for (
      let i = 0;
      i < 30 && (await service.get(job.id))?.state !== 'completed';
      i++
    )
      await new Promise((resolve) => setTimeout(resolve, 5));
    assert.equal((await service.get(job.id))?.state, 'completed');
  } finally {
    release();
    await service.close();
  }
});
