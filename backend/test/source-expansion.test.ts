import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readConfig } from '../src/config.js';
import { StoreHttp } from '../src/http.js';
import {
  parsePublicCatalog,
  daastanCandidates,
} from '../src/public-catalogs.js';
import { parseProduct, searchCandidates } from '../src/parser.js';
import { parseListings } from '../src/listings.js';
import { productUrl } from '../src/product-urls.js';
import { sitemapCandidates, categoryCandidates } from '../src/sitemaps.js';
import { searchStore } from '../src/connectors.js';
import { storeById } from '../src/stores.js';
import { SourceError } from '../src/types.js';

const config = readConfig({ NODE_ENV: 'test', SOURCE_RETRY_WAIT_MS: '0' });
const source = (id: string) => storeById.get(id)!;
const unsupported = (error: unknown) =>
  error instanceof SourceError && error.status === 'unsupported';

test('KitabX suggestions retain product stock and price, reject foreign links and unrelated matches', () => {
  const store = source('kitabx');
  const item = {
    title: 'The Intelligent Investor',
    url: `${store.origin}/shop/english/the-intelligent-investor/`,
    price: '₨ 1,300',
    stock: true,
  };
  const offers = parsePublicCatalog(
    {
      items: [
        item,
        { ...item, title: 'Different Book' },
        { ...item, url: 'https://other.example/shop/book' },
      ],
    },
    store,
    'Intelligent Investor',
    3,
  );
  assert.equal(offers.length, 1);
  assert.equal(offers[0]?.price, '1300.00');
  assert.equal(offers[0]?.availability, 'in_stock');
  assert.equal(
    parsePublicCatalog(
      { items: [{ ...item, stock: false }] },
      store,
      'Investor',
      3,
    )[0]?.availability,
    'out_of_stock',
  );
  assert.equal(
    parsePublicCatalog(
      { items: [{ ...item, stock: 'yes' }] },
      store,
      'Investor',
      3,
    )[0]?.availability,
    'unknown',
  );
  assert.deepEqual(parsePublicCatalog({ items: [] }, store, 'Missing', 3), []);
  assert.throws(
    () => parsePublicCatalog({ items: [item] }, store, 'Missing', 3),
    unsupported,
  );
  assert.throws(
    () => parsePublicCatalog({ error: 'changed' }, store, 'Investor', 3),
    unsupported,
  );
});

test('Booktopia uses selling price, never supplier cost; unknown stock is not inferred from thresholds', () => {
  const store = source('booktopia');
  const book = {
    name: 'Namal',
    slug: 'namal-yakja',
    selling_price: '1499',
    company_price: '1200',
    stock_status: 'low',
    min_stock: 10,
    language: 'ur',
    type: 'Copy',
  };
  const [offer] = parsePublicCatalog({ products: [book] }, store, 'Namal', 3);
  assert.equal(offer?.price, '1499.00');
  assert.equal(offer?.availability, 'in_stock');
  assert.equal(offer?.metadata.editionType, 'Copy');
  assert.equal(offer?.binding, null);
  const [missing] = parsePublicCatalog(
    { products: [{ ...book, selling_price: null, stock_status: null }] },
    store,
    'Namal',
    3,
  );
  assert.equal(missing?.price, null);
  assert.equal(missing?.availability, 'unknown');
  assert.equal(
    parsePublicCatalog(
      { products: [{ ...book, stock_status: 'out_of_stock' }] },
      store,
      'Namal',
      3,
    )[0]?.availability,
    'out_of_stock',
  );
  assert.throws(
    () =>
      parsePublicCatalog(
        { products: [{ ...book, slug: '../cart' }] },
        store,
        'Namal',
        3,
      ),
    unsupported,
  );
});

test('public JSON adapters use code-defined endpoints and do not make product detail requests', async () => {
  for (const [id, path, data] of [
    ['kitabx', '/wp-json/kitabx/v1/suggest?q=Namal', { items: [] }],
    ['booktopia', '/search?q=Namal', { products: [] }],
  ] as const) {
    const store = source(id),
      calls: string[] = [];
    const http = {
      json: async (_store: unknown, url: string) => {
        calls.push(url);
        return data;
      },
    } as unknown as StoreHttp;
    assert.deepEqual(await searchStore(store, 'Namal', http, config), []);
    assert.deepEqual(calls, [store.origin + path]);
  }
});

test('OpenCart preserves different product IDs on index.php and strips search tracking', () => {
  const store = source('maktaba-danyal');
  const html =
    '<main><a href="/index.php?route=product/product&product_id=1&search=Tamasha">Tamasha One</a><a href="/index.php?route=product/product&product_id=2">Tamasha Two</a></main>';
  const candidates = searchCandidates(html, store, 'Tamasha', 3).urls;
  assert.equal(candidates.length, 2);
  assert.notEqual(candidates[0], candidates[1]);
  const detail =
    '<h1>Tamasha One</h1><script type="application/ld+json">{"@type":"Product","name":"Tamasha One","url":"/index.php?route=product/product&product_id=2","offers":{"price":"9","availability":"https://schema.org/InStock"}}</script>';
  assert.equal(
    parseProduct(detail, candidates[0]!, store, 'Tamasha')[0]?.availability,
    'unknown',
  );
});

test('OpenCart details select sale price and exact stock, ISBN and binding rows', () => {
  const store = source('maktaba-danyal');
  const html =
    '<main><div><h1>Tamasha</h1><ul><li>Author: Samia Altaf</li><li>ISBN: 978-969-419-129-4</li><li>Binding: Paper Back</li><li>Availability: Out of Stock</li><li>Book Language: Urdu</li></ul><span class="price-old">Rs.1495</span><span class="newprice">Rs.950</span><button>Add to Cart</button></div></main>';
  const [offer] = parseProduct(
    html,
    `${store.origin}/index.php?route=product/product&product_id=231`,
    store,
    'Tamasha',
  );
  assert.equal(offer?.price, '950.00');
  assert.equal(offer?.availability, 'out_of_stock');
  assert.equal(offer?.isbn, '9789694191294');
  assert.equal(offer?.binding, 'Paper Back');
  assert.equal(offer?.language, 'Urdu');
});

test('Linkshop author links do not invalidate a product card or supply stock', () => {
  const store = source('linkshop');
  const html =
    '<main><div class="product-thumb"><div class="stats"><span class="stat-1">Writer: <a href="/bano-qudsia">Bano Qudsia</a></span></div><div class="name"><a href="/raja-gidh?search=Raja">Raja Gidh</a></div><span class="price-new">Rs.1200</span><a>Add to Cart</a></div></main>';
  const [offer] = parseListings(html, store, 'Raja Gidh', 3);
  assert.equal(offer?.price, '1200.00');
  assert.equal(offer?.author, 'Bano Qudsia');
  assert.equal(offer?.availability, 'unknown');
  assert.equal(offer?.url, `${store.origin}/raja-gidh`);
});

test('Linkshop detail stock and price cannot come from recommended books outside its product panel', () => {
  const store = source('linkshop');
  const [offer] = parseProduct('<div class="site-wrapper"><h1>Raja Gidh</h1><div class="product-info"><div class="product-right"><span class="price-new">Rs.1200</span><p>Availability: Out of Stock</p></div></div><aside><p>Availability: In Stock Rs.1</p></aside></div>', `${store.origin}/raja-gidh`, store, 'Raja Gidh');
  assert.equal(offer?.price, '1200.00');
  assert.equal(offer?.availability, 'out_of_stock');
});

test('StudentStore scoped variant-bound forms work without borrowing neighbouring stock', () => {
  const store = source('studentstore');
  const card = (title: string, disabled: string) =>
    `<div class="hdt-card-product"><a class="hdt-card-product__title" href="/products/${title.toLowerCase().replaceAll(' ', '-')}">${title}</a><hdt-price>Sale priceRs.249</hdt-price><form action="/cart/add"><input name="id" value="123"><button type="submit" ${disabled}>Add to cart</button></form></div>`;
  const [offer] = parseListings(
    `<main>${card('Atomic Habits', '')}${card('Other Book', 'disabled')}</main>`,
    store,
    'Atomic Habits',
    3,
  );
  assert.equal(offer?.price, '249.00');
  assert.equal(offer?.availability, 'in_stock');
  assert.equal(
    parseListings(
      `<main>${card('Atomic Habits', 'disabled')}${card('Other Book', '')}</main>`,
      store,
      'Atomic Habits',
      3,
    )[0]?.availability,
    'unknown',
  );
});

test('Kitabain uses its dedicated search parameter and preserves seller condition without inventing stock', async () => {
  const store = source('kitabain'),
    calls: string[] = [];
  const http = {
    html: async (_store: unknown, url: string) => {
      calls.push(url);
      return url.includes('/searchbooks/')
        ? '<main><a href="/booksdetail/Self-Help/Atomic-habits-220150">Atomic habits</a></main>'
        : '<div class="bookdtl-wrap"><h1>Atomic habits</h1><p>By: James Clear ISBN: ISBN-13: 978-0735211292 Condition: Brand New Price: Rs 900.00</p><a>Add To Cart</a></div>';
    },
  } as unknown as StoreHttp;
  const [offer] = await searchStore(store, 'Atomic Habits', http, config);
  assert.match(calls[0]!, /searchbooks\/all\?search_books=Atomic%20Habits/);
  assert.equal(offer?.price, '900.00');
  assert.equal(offer?.author, 'James Clear');
  assert.equal(offer?.metadata.condition, 'Brand New');
  assert.equal(offer?.availability, 'unknown');
});

test('Daastan ignores author results and keeps e-book/paperback offers separate at a shared URL', async () => {
  const store = source('daastan');
  const response =
    '<h3>Authors</h3><a href="/dust-author">Dust Author</a><h3>Books</h3><a href="/book/2004">Dust</a>';
  assert.deepEqual(
    daastanCandidates('<h3>Authors</h3><h3>Books</h3>', store, 'Missing', 3),
    [],
  );
  assert.throws(
    () => daastanCandidates('<html>Changed page</html>', store, 'Dust', 3),
    unsupported,
  );
  const data = {
    '@type': 'Book',
    name: 'Dust',
    bookFormat: 'https://schema.org/Paperback',
    offers: [
      {
        name: 'E-book edition',
        url: '/book/2004',
        price: '500',
        priceCurrency: 'PKR',
        availability: 'https://schema.org/InStock',
      },
      {
        name: 'Paperback edition',
        url: '/book/2004',
        price: '1000',
        priceCurrency: 'PKR',
        availability: 'https://schema.org/OutOfStock',
      },
    ],
  };
  const http = {
    postSearch: async () => response,
    html: async () =>
      `<h1>Dust</h1><script type="application/ld+json">${JSON.stringify(data)}</script>`,
  } as unknown as StoreHttp;
  const offers = await searchStore(store, 'Dust', http, config);
  assert.equal(offers.length, 2);
  assert.notEqual(offers[0]?.id, offers[1]?.id);
  assert.equal(offers[0]?.binding, 'E-book');
  assert.equal(offers[1]?.binding, 'Paperback');
  assert.equal(offers[1]?.availability, 'out_of_stock');
  assert.equal(offers[1]?.price, '1000.00');
});

test('Faisal server-rendered details expose explicit stock without an API request', async () => {
  const store = source('faisalkitabghar');
  const http = {
    html: async (_store: unknown, url: string) =>
      url.includes('/search?')
        ? '<main><a href="/product/1">Faisal English Picture Book</a></main>'
        : '<main><div><h1>Faisal English Picture Book</h1><span>Price</span><span>Rs. 140</span><span>Availability</span><span>In Stock</span></div><aside>Rs. 1 Out of stock</aside></main>',
  } as unknown as StoreHttp;
  const [offer] = await searchStore(
    store,
    'English Picture Book',
    http,
    config,
  );
  assert.equal(offer?.price, '140.00');
  assert.equal(offer?.availability, 'in_stock');
  assert.deepEqual(
    searchCandidates(
      '<main>We couldn’t find any books matching your query</main>',
      store,
      'Missing',
      3,
    ),
    { urls: [], noResults: true },
  );
});

test('Faisal streamed Next.js results outside main are read without executing scripts', () => {
  const store = source('faisalkitabghar');
  const html =
    '<main><template id="B:0"></template>Loading...</main><div hidden id="S:0"><a href="/product/1">Faisal English Picture Book</a></div><script>untrusted()</script>';
  assert.deepEqual(
    searchCandidates(html, store, 'English Picture Book', 3).urls,
    [`${store.origin}/product/1`],
  );
});

test('advertised nested sitemaps handle Webx paths, avoid off-origin shards and keep bounded misses incomplete', async () => {
  const store = source('bookberry'),
    seen: string[] = [];
  const http = {
    memo: async (_k: string, _t: number, loader: () => Promise<unknown>) =>
      loader(),
    sitemaps: async () => [`${store.origin}/catalog-index.xml`],
    html: async (_store: unknown, url: string) => {
      seen.push(url);
      if (url.endsWith('catalog-index.xml'))
        return `<sitemapindex><sitemap><loc>https://other.example/products.xml</loc></sitemap><sitemap><loc>${store.origin}/nested.xml</loc></sitemap></sitemapindex>`;
      if (url.endsWith('nested.xml'))
        return `<sitemapindex><sitemap><loc>${store.origin}/product-sitemap.xml</loc></sitemap></sitemapindex>`;
      return `<urlset><url><loc>${store.origin}/english-books/nonfiction/selfhelp/atomic-habits</loc></url></urlset>`;
    },
  } as unknown as StoreHttp;
  assert.equal(
    (
      await sitemapCandidates(
        store,
        'Atomic Habits',
        http,
        config,
        AbortSignal.timeout(1000),
      )
    ).length,
    1,
  );
  assert.equal(seen.length, 3);
  assert.ok(seen.every((url) => new URL(url).origin === store.origin));
  await assert.rejects(
    sitemapCandidates(
      store,
      'Missing',
      http,
      config,
      AbortSignal.timeout(1000),
    ),
    unsupported,
  );
  assert.deepEqual(
    parseProduct(
      '<h1>Atomic Habits category</h1>',
      `${store.origin}/english-books/nonfiction/selfhelp`,
      store,
      'Atomic Habits',
    ),
    [],
  );
});

test('sitemap rate limits stop traversal rather than switching discovery endpoints', async () => {
  const seen: string[] = [],
    store = source('bookberry');
  const http = {
    memo: async (_k: string, _t: number, loader: () => Promise<unknown>) =>
      loader(),
    html: async (_s: unknown, url: string) => {
      seen.push(url);
      throw new SourceError('rate_limited', 'cooldown');
    },
  } as unknown as StoreHttp;
  await assert.rejects(
    sitemapCandidates(
      store,
      'Atomic Habits',
      http,
      config,
      AbortSignal.timeout(1000),
    ),
    (error: unknown) =>
      error instanceof SourceError && error.status === 'rate_limited',
  );
  assert.equal(seen.length, 1);
});

test('Oxford category discovery uses product cards, normalizes double slashes and cannot claim exhaustive no-match', async () => {
  const store = source('oup');
  const http = {
    html: async () =>
      `<main><a href="/category.html">Atomic Habits</a><div class="product_card"><div class="product_title"><a href="${store.origin}//english-book-1.html">Oxford English Book 1</a></div></div></main>`,
  } as unknown as StoreHttp;
  const urls = await categoryCandidates(
    store,
    'Oxford English Book 1',
    http,
    config,
    AbortSignal.timeout(1000),
  );
  assert.deepEqual(urls, [`${store.origin}/english-book-1.html`]);
  await assert.rejects(
    categoryCandidates(
      store,
      'Missing',
      http,
      config,
      AbortSignal.timeout(1000),
    ),
    unsupported,
  );
});

test('related habit books never satisfy an Atomic Habits query and disabled sources never fetch', async () => {
  const store = source('kitabshow');
  const candidates = searchCandidates(
    '<main><a href="/products/power-of-habit">The Power of Habit</a></main>',
    store,
    'Atomic Habits',
    3,
  ).urls;
  assert.equal(candidates.length, 1);
  assert.deepEqual(
    parseProduct(
      '<h1>The Power of Habit</h1><script type="application/ld+json">{"@type":"Product","name":"The Power of Habit","author":"Charles Duhigg","offers":{"price":"1000","availability":"https://schema.org/InStock"}}</script>',
      candidates[0]!,
      store,
      'Atomic Habits',
    ),
    [],
  );
  let calls = 0;
  const http = {
    html: async () => {
      calls++;
      return '';
    },
  } as unknown as StoreHttp;
  await assert.rejects(
    searchStore(source('kitabmarkaz-com'), 'Atomic Habits', http, config),
    unsupported,
  );
  assert.equal(calls, 0);
  assert.equal(
    productUrl('/index.php?route=account/login', source('maktaba-danyal')),
    null,
  );
});

test('author searches retain title-only candidates and verify their author on the product page', async () => {
  const store = source('bookcorner');
  const http = {
    html: async (_store: unknown, url: string) =>
      url.includes('/search/')
        ? '<main><a href="/book/atomic-habits">Atomic Habits</a></main>'
        : '<h1>Atomic Habits</h1><div>Author: James Clear PKR: 800 Available ADD TO CART Binding: paperback</div>',
  } as unknown as StoreHttp;
  assert.equal(
    (await searchStore(store, 'James Clear', http, config))[0]?.title,
    'Atomic Habits',
  );
});
