import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readConfig } from '../src/config.js';
import { StoreHttp } from '../src/http.js';
import { parseShopifyProduct } from '../src/public-catalogs.js';
import { searchStore } from '../src/connectors.js';
import { selectedStores, storeById } from '../src/stores.js';
import { SourceError } from '../src/types.js';

const config = readConfig({ NODE_ENV: 'test', SOURCE_RETRY_WAIT_MS: '0' });
const sang = storeById.get('sangemeel')!;
const product = {
  id: 123,
  title: 'Raja Gidh - Bano Qudsia',
  handle: 'raja-gidh',
  url: '/products/raja-gidh',
  available: true,
  variants: [
    {
      id: 1,
      title: 'Paperback',
      available: true,
      price: 120000,
      sku: '969350514X',
    },
    { id: 2, title: 'Hardcover', available: false, price: 200000, sku: '' },
    { id: 3, title: 'Board book', price: 300000 },
  ],
};

test('Shopify Ajax keeps each variant stock, subunit price, format and purchase link together', () => {
  const offers = parseShopifyProduct(
    product,
    sang,
    `${sang.origin}/products/raja-gidh`,
    'Raja Gidh',
    'PKR',
  );
  assert.equal(offers.length, 3);
  assert.equal(offers[0]?.price, '1200.00');
  assert.equal(offers[0]?.isbn, '9789693505146');
  assert.equal(offers[0]?.binding, 'Paperback');
  assert.equal(offers[1]?.price, '2000.00');
  assert.equal(offers[1]?.availability, 'out_of_stock');
  assert.equal(offers[2]?.availability, 'unknown');
  assert.notEqual(offers[0]?.id, offers[1]?.id);
  assert.match(offers[1]!.url, /variant=2$/);
  assert.equal(
    parseShopifyProduct(
      product,
      sang,
      `${sang.origin}/products/raja-gidh?variant=2`,
      'Raja Gidh',
      null,
    )[0]?.currency,
    null,
  );
});

test('Shopify Ajax rejects mismatched product identity and cannot invent ISBN or stock', () => {
  assert.throws(
    () =>
      parseShopifyProduct(
        { ...product, handle: 'other-book' },
        sang,
        `${sang.origin}/products/raja-gidh`,
        'Raja Gidh',
        'PKR',
      ),
    SourceError,
  );
  assert.throws(
    () =>
      parseShopifyProduct(
        { ...product, url: 'https://other.example/products/raja-gidh' },
        sang,
        `${sang.origin}/products/raja-gidh`,
        'Raja Gidh',
        'PKR',
      ),
    SourceError,
  );
  assert.throws(
    () =>
      parseShopifyProduct(
        { ...product, variants: [] },
        sang,
        `${sang.origin}/products/raja-gidh`,
        'Raja Gidh',
        'PKR',
      ),
    SourceError,
  );
  assert.deepEqual(
    parseShopifyProduct(
      product,
      sang,
      `${sang.origin}/products/raja-gidh`,
      '9780451526533',
      'PKR',
    ),
    [],
  );
});

test('Sang-e-meel uses documented product JSON as its primary detail route', async () => {
  const seen: string[] = [];
  const http = {
    html: async (_store: unknown, url: string) => {
      seen.push(url);
      assert.match(url, /\/search\?/);
      return '<script>Shopify.currency = {"active":"PKR"}</script><main><a href="/products/raja-gidh">Raja Gidh - Bano Qudsia</a></main>';
    },
    json: async (_store: unknown, url: string) => {
      seen.push(url);
      return product;
    },
  } as unknown as StoreHttp;
  const offers = await searchStore(sang, 'Raja Gidh', http, config);
  assert.equal(offers.length, 3);
  assert.equal(offers[0]?.availability, 'in_stock');
  assert.equal(offers[0]?.currency, 'PKR');
  assert.deepEqual(seen, [
    `${sang.origin}/search?type=product&q=Raja%20Gidh`,
    `${sang.origin}/products/raja-gidh.js`,
  ]);
});

test('JSON rate limits retain an existing listing without HTML endpoint hopping or fake stock', async () => {
  let htmlCalls = 0,
    jsonCalls = 0;
  const http = {
    html: async () => {
      htmlCalls++;
      return '<main><div class="card-wrapper"><a class="card-title" href="/products/raja-gidh">Raja Gidh</a><span class="price">Rs.1200</span></div></main>';
    },
    json: async () => {
      jsonCalls++;
      throw new SourceError('rate_limited', 'Source cooldown');
    },
  } as unknown as StoreHttp;
  const [offer] = await searchStore(sang, 'Raja Gidh', http, config);
  assert.equal(offer?.price, '1200.00');
  assert.equal(offer?.availability, 'unknown');
  assert.equal(htmlCalls, 1);
  assert.equal(jsonCalls, 1);
});

test('Ilmi returns priced search cards without depending on inaccessible detail routes', async () => {
  const store = storeById.get('ilmibookhouse')!;
  let calls = 0;
  const http = {
    html: async (_store: unknown, url: string) => {
      calls++;
      assert.match(url, /\/search\?/);
      return '<main><div class="card-wrapper wbproduct-container"><a href="/products/mdcat-chemistry"><img alt="MDCAT Chemistry By Fazal Raheem"></a><h3 class="product-title">MDCAT Chemistry By Fazal Raheem</h3><span class="price-item--sale">Rs.800.00 PKR</span><span class="price"><span>Rs.1000.00 PKR</span></span></div></main>';
    },
  } as unknown as StoreHttp;
  const [offer] = await searchStore(store, 'MDCAT', http, config);
  assert.equal(offer?.price, '800.00');
  assert.equal(offer?.availability, 'unknown');
  assert.equal(offer?.author, 'Fazal Raheem');
  assert.equal(calls, 1);
});

test('suspended and restricted sources never fetch and are excluded from default searches', async () => {
  let calls = 0;
  const http = {
    html: async () => {
      calls++;
      return '';
    },
    json: async () => {
      calls++;
      return {};
    },
  } as unknown as StoreHttp;
  for (const id of [
    'ferozsons',
    'paramount',
    'booksvilla',
    'saeedbookbank',
    'darussalam',
    'kitabmarkaz-com',
  ]) {
    assert.equal(storeById.get(id)?.retired, true);
    assert.ok(!selectedStores([]).includes(id));
    await assert.rejects(
      searchStore(storeById.get(id)!, 'Atomic Habits', http, config),
      SourceError,
    );
  }
  assert.equal(calls, 0);
  assert.ok(storeById.get('onlinebookshop')?.enabled);
  assert.ok(storeById.get('kitabmarkaz-shop')?.enabled);
  assert.ok(selectedStores([]).includes('sangemeel'));
});

test('a valid Online Bookshop no-match response is not an unreachable-store failure', async () => {
  const http = {
    html: async () => '<main><h1>No results found</h1></main>',
  } as unknown as StoreHttp;
  assert.deepEqual(
    await searchStore(
      storeById.get('onlinebookshop')!,
      'Missing Title',
      http,
      config,
    ),
    [],
  );
});
