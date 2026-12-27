import { test } from 'node:test';
import assert from 'node:assert/strict';
import request from 'supertest';
import { pino } from 'pino';
import {
  bindingFormat,
  formatFromTitle,
  normalizeOffer,
  filterListings,
} from '../src/filters.js';
import { parseListings } from '../src/listings.js';
import { createApp } from '../src/app.js';
import { readConfig } from '../src/config.js';
import { State } from '../src/state.js';
import { Database } from '../src/database.js';
import { SearchService } from '../src/search.js';
import { storeById } from '../src/stores.js';
import type { Offer } from '../src/types.js';

function offer(overrides: Partial<Offer>): Offer {
  return {
    id: 'paper',
    storeId: 'bookcorner',
    storeName: 'Book Corner',
    title: 'A Book',
    author: null,
    url: 'https://bookcorner.shop/book/example',
    imageUrl: null,
    price: '500.00',
    currency: 'PKR',
    isbn: null,
    language: 'en',
    binding: 'Softcover',
    publisher: null,
    availability: 'in_stock',
    availabilityEvidence: 'Available',
    checkedAt: new Date().toISOString(),
    matchScore: 1,
    metadata: {},
    ...overrides,
  };
}
test('binding aliases normalize and unexplained retailer codes remain unknown', () => {
  for (const input of [
    'Paperback',
    'Softcover',
    'MassMarketPaperback',
    'P/B',
    'PB',
  ])
    assert.equal(bindingFormat(input), 'paperback', input);
  for (const input of [
    'Hardback',
    'Hard Cover',
    'HC',
    'https://schema.org/Hardcover',
  ])
    assert.equal(bindingFormat(input), 'hardcover', input);
  assert.equal(bindingFormat('BoardBook'), 'board_book');
  assert.equal(bindingFormat('Spiral-bound'), 'spiral_bound');
  assert.equal(bindingFormat('https://schema.org/EBook'), 'ebook');
  assert.equal(bindingFormat('Audiobook'), 'audiobook');
  assert.equal(bindingFormat('Boxed Set'), 'box_set');
  assert.equal(bindingFormat('T'), 'unknown');
  assert.equal(bindingFormat('Paperback / Hardcover'), 'unknown');
});
test('only explicit title annotations supply format evidence', () => {
  assert.equal(formatFromTitle('A Book [Paperback - 2025]'), 'paperback');
  assert.equal(formatFromTitle('A Book (Hardback)'), 'hardcover');
  assert.equal(formatFromTitle('A Book - Hardcover'), 'hardcover');
  assert.equal(formatFromTitle('The Paperback Writer'), 'unknown');
  assert.equal(normalizeOffer(offer({ binding: 'T' })).format, 'unknown');
});
test('format-specific variants keep their own stock, price and purchase links', () => {
  const variants = [
    {
      id: 1,
      title: 'Paperback',
      option1: 'Paperback',
      available: true,
      price: 50000,
      sku: '9781847941831',
    },
    {
      id: 2,
      title: 'Hardback',
      option1: 'Hardback',
      available: false,
      price: 150000,
      sku: '9780735211292',
    },
  ];
  const html = `<main><div class="card-wrapper"><div class="product-item" data-json-product='${JSON.stringify({ variants })}'><a class="card-title" href="/products/a-book">A Book</a><div class="price">Rs.500</div></div></div></main>`;
  const offers = parseListings(
    html,
    storeById.get('liberty')!,
    'A Book',
    1,
  ).map(normalizeOffer);
  assert.equal(offers.length, 2);
  const paperback = offers.find((offer) => offer.format === 'paperback')!,
    hardcover = offers.find((offer) => offer.format === 'hardcover')!;
  assert.equal(paperback.price, '500.00');
  assert.equal(paperback.availability, 'in_stock');
  assert.match(paperback.url, /variant=1$/);
  assert.equal(hardcover.price, '1500.00');
  assert.equal(hardcover.availability, 'out_of_stock');
  assert.match(hardcover.url, /variant=2$/);
  assert.equal(
    filterListings(offers, { availability: 'in_stock', formats: ['hardcover'] })
      .length,
    0,
  );
});
test('PKR bounds exclude missing and foreign prices; descending sort keeps them last', () => {
  const offers = [
    offer({ id: 'unknown', price: null }),
    offer({ id: 'usd', currency: 'USD', price: '1.00' }),
    offer({ id: 'cheap' }),
    offer({ id: 'costly', price: '1500.00' }),
  ].map(normalizeOffer);
  assert.deepEqual(
    filterListings(offers, { minPrice: 500, maxPrice: 500 }).map(
      (offer) => offer.id,
    ),
    ['cheap'],
  );
  assert.deepEqual(
    filterListings(offers, { sort: 'price_desc' }).map((offer) => offer.id),
    ['costly', 'cheap', 'unknown', 'usd'],
  );
});
test('POST, polling, SSE and GET search apply filters without re-scraping or altering coverage', async () => {
  const config = readConfig({
      NODE_ENV: 'test',
      RATE_LIMIT_MAX: '1000',
      DEFAULT_STORE_IDS: 'bookcorner',
    }),
    state = new State(config);
  let calls = 0;
  const items = [
    offer({}),
    offer({
      id: 'hard',
      binding: 'https://schema.org/Hardcover',
      language: 'ur',
      price: '1500.00',
    }),
    offer({
      id: 'sold',
      binding: 'Hardback',
      availability: 'out_of_stock',
      price: '1000.00',
    }),
    offer({
      id: 'unknown',
      binding: 'T',
      price: null,
      language: null,
      availability: 'unknown',
    }),
    offer({
      id: 'usd',
      binding: 'HC',
      currency: 'USD',
      price: '1.00',
      language: 'ur',
    }),
  ];
  const service = new SearchService(
    config,
    state,
    new Database(config),
    pino({ level: 'silent' }),
    async () => {
      calls++;
      return items;
    },
  );
  await service.initialize();
  const app = createApp(config, service, pino({ level: 'silent' }));
  try {
    const start = await request(app)
      .post('/api/v1/searches')
      .send({
        query: 'A Book',
        filters: {
          formats: ['hardcover'],
          language: 'ur',
          minPrice: 500,
          maxPrice: 2000,
        },
      });
    assert.equal(start.status, 202);
    const stream = await request(app).get(start.body.links.events);
    assert.match(stream.text, /event: complete/);
    const saved = await request(app).get(start.body.links.results);
    assert.deepEqual(
      saved.body.offers.map((offer: Offer) => offer.id),
      ['hard'],
    );
    assert.equal(saved.body.offers[0].binding, 'Hardcover');
    assert.equal(saved.body.totalOffers, 5);
    assert.equal(
      saved.body.facets.formats.find(
        (item: { value: string }) => item.value === 'hardcover',
      ).count,
      3,
    );
    assert.equal(saved.body.sources[0].matchedOffers, 5);
    assert.equal(saved.body.progress.successful, 1);
    const paperback = await request(app).get(
      start.body.links.results + '?formats=paperback&availability=all',
    );
    assert.deepEqual(
      paperback.body.offers.map((offer: Offer) => offer.id),
      ['paper'],
    );
    const cleared = await request(app).get(
      start.body.links.results + '?formats=&availability=all',
    );
    assert.equal(cleared.body.offers.length, 5);
    const event = await request(app).get(
      start.body.links.events + '?formats=paperback&availability=all',
    );
    for (const match of event.text.matchAll(/^data: (.+)$/gm)) {
      const frame = JSON.parse(match[1]!);
      assert.ok(
        frame.offers.every((offer: Offer) => offer.format === 'paperback'),
      );
    }
    const same = await request(app).get(
      '/api/v1/search?q=A%20Book&formats=paperback&availability=all',
    );
    assert.equal(same.status, 202);
    await request(app).get(same.body.links.events);
    const cached = await request(app).get(same.body.links.results);
    assert.deepEqual(
      cached.body.offers.map((offer: Offer) => offer.id),
      ['paper'],
    );
    assert.equal(calls, 1);
    for (const suffix of [
      'formats=invalid',
      'minPrice=-1',
      'minPrice=abc',
      'minPrice=2000&maxPrice=500',
      'sort=invalid',
    ])
      assert.equal(
        (await request(app).get(start.body.links.results + '?' + suffix))
          .status,
        400,
        suffix,
      );
    assert.equal(
      (
        await request(app)
          .post('/api/v1/searches')
          .send({ query: 'A Book', filters: { minPrice: 2000, maxPrice: 500 } })
      ).status,
      400,
    );
    assert.equal(
      (await request(app).get(start.body.links.events + '?formats=invalid'))
        .status,
      400,
    );
  } finally {
    await service.close();
  }
});
