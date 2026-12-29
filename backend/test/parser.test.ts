import { test } from 'node:test';
import assert from 'node:assert/strict';
import { availability, matchScore, normalize, priceValue, safePublicUrl, searchIdentity, validIsbn } from '../src/normalize.js';
import { discoverSearch, parseProduct, searchCandidates } from '../src/parser.js';
import { storeById } from '../src/stores.js';
import { parseRobots, robotsAllows } from '../src/robots.js';

const corner = storeById.get('bookcorner')!, liberty = storeById.get('liberty')!;
test('ISBN check digits, ISBN-10 equivalence and invalid SKUs', () => {
  assert.equal(validIsbn('0-451-52653-8'), '9780451526533');
  assert.equal(validIsbn('978-969-662-309-0'), '9789696623090');
  assert.equal(validIsbn('9789696623091'), null); assert.equal(validIsbn('1234567890128'), null);
});
test('normalization and conservative matching do not merge numeric titles', () => {
  assert.notEqual(searchIdentity('C++'), searchIdentity('C#'));
  assert.equal(normalize('كِتاب ي'), 'کتاب ی');
  assert.equal(matchScore('1984', '19840', null, null), 0);
  assert.equal(matchScore('Oxford English Book 1', 'Oxford English Book 2', null, null), 0);
  assert.equal(matchScore('Oxford International Primary English Book 1', 'Oxford International Lower Secondary English Book 1', null, null), 0);
  assert.equal(matchScore('Atomic Habits', 'Atomic Habits: A New Edition', null, null), 0.98);
  assert.equal(matchScore('9780451526533', '1984', null, '0451526538'), 1);
  assert.equal(matchScore('Unrelated Words', 'Atomic Habits', null, null), 0);
});
test('stock states and monetary parsing are conservative', () => {
  assert.equal(availability('https://schema.org/InStock'), 'in_stock');
  assert.equal(availability('OUT OF STOCK'), 'out_of_stock');
  assert.equal(availability('Available to order'), 'backorder');
  assert.equal(availability('Add to cart'), 'unknown');
  assert.equal(priceValue('PKR 1,199/-'), '1199.00'); assert.equal(priceValue('500–900'), null);
});
test('external links and active URL schemes cannot become source requests', () => {
  assert.equal(safePublicUrl('http://169.254.169.254/latest/meta-data', corner.origin), null);
  assert.equal(safePublicUrl('javascript:alert(1)', corner.origin), null);
  assert.equal(safePublicUrl('/book/a?utm_source=x', corner.origin), `${corner.origin}/book/a`);
});
test('Book Corner extraction excludes recommendation stock and description prices', () => {
  const html = `<h1>Atomic Habits</h1><div>Author: James Clear PKR: 1,199/- Available ADD TO CART Book in Cart
    Binding: paperback Categories: ENGLISH Publisher: MISC Share:</div>
    <h2>About the book</h2><p>OUT OF STOCK PKR: 1</p><h2>RELATED BOOKS</h2><div>OUT OF STOCK</div>`;
  const [offer] = parseProduct(html, `${corner.origin}/book/atomic-habits`, corner, 'Atomic Habits');
  assert.equal(offer?.price, '1199.00'); assert.equal(offer?.availability, 'in_stock');
  assert.equal(offer?.author, 'James Clear'); assert.equal(offer?.binding, 'paperback');
});
test('Book Corner sold out and Urdu editions retain distinct metadata', () => {
  const [offer] = parseProduct(`<h1>1984 (Urdu)</h1><p>Author: George Orwell PKR: 1,050/- OUT OF STOCK
    Translator: Example Binding: hardback Pages: 320 ISBN: 978-969-662-309-0 Categories: NOVEL Publisher: Book Corner Share:</p>`,
    `${corner.origin}/book/1984-Novel`, corner, '1984');
  assert.equal(offer?.language, 'ur'); assert.equal(offer?.isbn, '9789696623090'); assert.equal(offer?.availability, 'out_of_stock');
});
test('structured variant stock, price, ISBN and deep links stay together', () => {
  const data = { '@type': 'Product', name: '1984', sku: '9780451526533', author: { name: 'George Orwell' }, offers: [
    { '@type': 'Offer', price: '876', priceCurrency: 'PKR', availability: 'https://schema.org/InStock', url: '/products/1984?variant=1' },
    { '@type': 'Offer', price: '1500', priceCurrency: 'PKR', availability: 'https://schema.org/OutOfStock', url: '/products/1984?variant=2' },
  ] };
  const offers = parseProduct(`<h1>1984</h1><script type="application/ld+json">${JSON.stringify(data)}</script>`, `${liberty.origin}/products/1984`, liberty, '1984');
  assert.equal(offers.length, 2); assert.equal(offers[0]?.price, '876.00'); assert.equal(offers[1]?.availability, 'out_of_stock');
  assert.notEqual(offers[0]?.id, offers[1]?.id); assert.equal(offers[0]?.isbn, '9780451526533');
});
test('unrelated structured recommendations do not make a main book appear available', () => {
  const html = `<h1>Actual Book</h1><script type="application/ld+json">{"@type":"Product","name":"Different Book","url":"/products/recommended","offers":{"price":"99","availability":"https://schema.org/InStock"}}</script>`;
  const [offer] = parseProduct(html, `${liberty.origin}/products/actual`, liberty, 'Actual Book');
  assert.equal(offer?.availability, 'unknown'); assert.equal(offer?.price, null);
});
test('a parent stock label is not copied onto variants with no individual stock evidence', () => {
  const data = { '@type': 'Product', name: '1984', availability: 'https://schema.org/InStock', offers: [
    { '@type': 'Offer', url: '/products/1984?variant=1', price: '500', priceCurrency: 'PKR' },
    { '@type': 'Offer', url: '/products/1984?variant=2', price: '700', priceCurrency: 'PKR' },
  ] };
  const offers = parseProduct(`<h1>1984</h1><script type="application/ld+json">${JSON.stringify(data)}</script>`, `${liberty.origin}/products/1984`, liberty, '1984');
  assert.equal(offers.length, 2); assert.ok(offers.every(offer => offer.availability === 'unknown'));
});
test('search extraction scopes links, handles explicit no-match, preserves editions', () => {
  const html = `<header><a href="/book/suggestion">Suggestion</a></header><main><h1>Results</h1>
    <a href="/book/1984-2">1984</a><a href="/book/1984-Novel">1984 Urdu</a><a href="https://evil.example/book/x">1984</a></main>`;
  assert.equal(searchCandidates(html, corner, '1984', 3).urls.length, 2);
  assert.deepEqual(searchCandidates('<h1>Books Not Found for: nonexistent</h1>', corner, 'nonexistent', 3), { urls: [], noResults: true });
});
test('GET search discovery preserves public hidden fields, rejects POST-only forms', () => {
  const url = new URL(discoverSearch('<form action="/" method="get"><input type="search" name="s"><input type="hidden" name="post_type" value="product"></form>', corner, 'Atomic Habits'));
  assert.equal(url.searchParams.get('s'), 'Atomic Habits'); assert.equal(url.searchParams.get('post_type'), 'product');
  assert.throws(() => discoverSearch('<form method="post"><input name="q"></form>', corner, 'title'));
});
test('robots uses longest matching rule, allow tie and agent-specific groups', () => {
  const policy = parseRobots('User-agent: *\nDisallow: /search\nAllow: /search/public\nDisallow: /*?page=*\nCrawl-delay: 3', 'PakistanBooksSearch/1.0');
  assert.equal(robotsAllows(policy, new URL('https://x.test/search?q=a')), false);
  assert.equal(robotsAllows(policy, new URL('https://x.test/search/public')), true);
  assert.equal(robotsAllows(policy, new URL('https://x.test/books?page=2')), false); assert.equal(policy.delay, 3000);
  const specific = parseRobots('User-agent: *\nAllow: /\nUser-agent: PakistanBooksSearch\nDisallow: /', 'PakistanBooksSearch/1.0');
  assert.equal(robotsAllows(specific, new URL('https://x.test/')), false);
});
