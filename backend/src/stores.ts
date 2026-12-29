import type { ConnectorKind, Store } from './types.js';

const entry = (id: string, name: string, origin: string, connector: ConnectorKind, options: Partial<Store> = {}): Store => ({
  id, name, origin, connector, enabled: true, defaultSelected: false, verification: 'experimental',
  note: 'Connector configured; search, stock accuracy and sustained access are not yet validated.', ...options,
});

export const stores: Store[] = [
  entry('bookcorner', 'Book Corner', 'https://bookcorner.shop', 'bookcorner', {
    defaultSelected: true, priority: 1, verification: 'initial_verified', note: 'Initial HTTP checks passed: two titles, a no-match query, available and sold-out product pages. Not load-tested.',
  }),
  entry('liberty', 'Liberty Books', 'https://libertybooks.com', 'shopify', {
    defaultSelected: true, priority: 3, verification: 'partial', note: 'Public search cards contain variant stock and prices. Product detail access can be rate-limited; matching card data is preserved.',
  }),
  entry('superbooks', 'SuperBooks', 'https://superbooks.pk', 'shopify', {
    defaultSelected: true, priority: 4, verification: 'partial', note: 'Public search cards expose price and variant purchase controls. Product detail access can be rate-limited.',
  }),
  entry('booksturner', 'Books Turner', 'https://booksturner.pk', 'shopify', {
    defaultSelected: true, priority: 7, verification: 'partial', note: 'Public Shopify search cards provide variant stock and prices. Detail requests are optional.',
  }),
  entry('sangemeel', 'Sang-e-meel', 'https://sangemeel.shop', 'shopify', { defaultSelected: true, verification: 'partial', note: 'Backend live audit returned explicit no-match for Atomic Habits; another query returned HTTP 429. Positive product matching remains unverified.' }),
  entry('ferozsons', 'Ferozsons', 'https://ferozsons.com.pk', 'shopify', { defaultSelected: true, verification: 'partial', note: 'Backend live search audit returned HTTP 429; availability remains unverified.' }),
  entry('vanguard', 'Vanguard Books', 'https://vanguardbooks.com', 'shopify', { defaultSelected: true, priority: 30, verification: 'partial', note: 'Shopify storefront confirmed. Listings are retained even when stock cannot be confirmed; slower verification runs after faster sources.' }),
  entry('paramount', 'Paramount Books', 'https://paramountbooks.com.pk', 'shopify', { note: 'Shopify catalogue. Search is robots-excluded; bounded product sitemap discovery is used. Product pages may return HTTP 429.' }),
  entry('booksvilla', 'Books Villa', 'https://booksvilla.com.pk', 'shopify', { note: 'Search is robots-excluded; bounded public product sitemap lookup is attempted.' }),
  entry('bookeve', 'Book Eve', 'https://bookeve.pk', 'discover', { defaultSelected: true, priority: 5, verification: 'partial', note: 'WooCommerce product cards provide explicit stock classes. Initial search/detail retrieval succeeded.' }),
  entry('bookberry', 'Bookberry', 'https://www.bookberry.pk', 'catalog', { verification: 'partial', note: 'Webx sitemap discovery supports nested product URLs; product JSON-LD provides price and stock. The bounded catalogue index is not exhaustive.' }),
  entry('gufhtugu', 'Gufhtugu', 'https://gufhtugu.com', 'catalog', { sitemapPaths: ['/sitemap_index.xml'], verification: 'partial', note: 'Search is robots-excluded. Uses the advertised product sitemaps and public product pages instead.' }),
  entry('cbpbook', 'CBPBOOK', 'https://cbpbook.com', 'discover', { defaultSelected: true, priority: 6, verification: 'initial_verified', note: 'Initial live search returned a matching in-stock product. Broader catalogue validation remains ongoing.' }),
  entry('csspoint', 'CSS Point', 'https://csspoint.com', 'discover'),
  entry('kitabshow', 'Kitab Show', 'https://www.kitabshow.com', 'shopify', { verification: 'partial', note: 'Public Shopify search. Related search results require strict title/author matching; rate limits remain possible.' }),
  entry('onlinebookshop', 'Online Bookshop.Pk', 'https://shop.onlinebookshop.pk', 'shopify'),
  entry('kitabmarkaz-com', 'Kitab Markaz (.com)', 'https://kitabmarkaz.com', 'discover', { enabled: false, retired: true, verification: 'restricted', note: 'Disabled: this domain now serves unrelated casino content, not a bookstore. It is separate from kitabmarkaz.shop.' }),
  entry('kitabmarkaz-shop', 'Kitab Markaz (.shop)', 'https://kitabmarkaz.shop', 'shopify'),
  entry('bukhari', 'Bukhari Books', 'https://bukharibooks.com', 'discover', { defaultSelected: true, priority: 8, verification: 'partial', note: 'Initial live Atomic Habits search returned a matching in-stock product. Uses public WooCommerce search and page information.' }),
  entry('kitabain', 'Kitabain', 'https://www.kitabain.com', 'kitabain', { verification: 'partial', note: 'Dedicated search_books GET search and booksdetail pages. Seller listings and condition are preserved; stock remains unknown without explicit evidence.' }),
  entry('saeedbookbank', 'Saeed Book Bank', 'https://www.saeedbookbank.com', 'discover', { note: 'HTTPS certificate expired during the latest audit. TLS verification remains enabled; access requires the retailer to repair its certificate.' }),
  entry('oup', 'Oxford University Press Pakistan', 'https://oup.com.pk', 'catalog', { categoryPaths: ['/school-textbooks/english.html', '/academic-generalbooks.html', '/children-sbooks.html'], note: 'Direct catalogue search is robots-excluded. Bounded allowed category/product discovery is used; prices may be recommended retail prices.' }),
  entry('daastan', 'Daastan', 'https://daastan.com', 'daastan', { verification: 'partial', note: 'Uses the storefront read-only POST search and /book/id pages. Paperback and e-book offers retain separate prices and stock evidence.' }),
  entry('faisalkitabghar', 'Faisal Kitab Ghar', 'https://www.faisalkitabghar.com', 'faisal', { verification: 'partial', note: 'Server-rendered /search and /product/id pages; primarily school curriculum books. Private/robots-excluded API routes are not used.' }),
  entry('readings', 'Readings', 'https://readings.com.pk', 'readings', {
    defaultSelected: true, priority: 2, verification: 'partial', note: 'Uses the unauthenticated public catalogue JSON loaded by the storefront, respecting the data host’s policy. Web /search is not fetched. PKR list prices are labelled; final discounts are confirmed at the store.',
  }),
  entry('darussalam', 'Darussalam Pakistan', 'https://darussalam.pk', 'shopify', {
    enabled: false, verification: 'restricted', note: 'Published terms restrict commercial/third-party use without permission. Disabled.',
  }),
  entry('kitabx', 'KitabX', 'https://kitabx.pk', 'kitabx', { defaultSelected: true, priority: 9, verification: 'partial', note: 'Public storefront suggestion JSON provides scoped price, stock and product links. Suggestions are bounded, not an exhaustive catalogue search.' }),
  entry('booktopia', 'Booktopia', 'https://booktopia.com.pk', 'booktopia', { defaultSelected: true, priority: 10, verification: 'partial', note: 'Uses the public storefront /search JSON route. Only explicit selling price and stock status are used; supplier prices are never displayed.' }),
  entry('studentstore', 'StudentStore', 'https://studentstore.pk', 'shopify', { defaultSelected: true, priority: 11, verification: 'partial', note: 'Shopify search-card data; keeps listings when optional product enrichment is rate-limited.' }),
  entry('citibooks', 'Citi Books', 'https://citibooks.org', 'discover', { defaultSelected: true, priority: 12, verification: 'partial', note: 'Public WooCommerce product search and scoped product cards. Non-book products and unrelated recommendations are excluded by matching.' }),
  entry('linkshop', 'Linkshop', 'https://www.linkshop.pk', 'opencart', { defaultSelected: true, priority: 13, verification: 'partial', note: 'Public OpenCart product search with dedicated pretty-URL and product detail support.' }),
  entry('maktaba-danyal', 'Maktaba-e-Danyal', 'https://maktaba-e-danyal.com', 'opencart', { defaultSelected: true, priority: 14, verification: 'partial', note: 'Public OpenCart search; product_id query links preserve individual product identity. Stock is not inferred from a generic cart button.' }),
  entry('jumhoori', 'Jumhoori Publications', 'https://jumhooripublications.com', 'discover', { defaultSelected: true, priority: 15, verification: 'partial', note: 'Public WooCommerce product search, prices and binding categories. Missing stock evidence remains unknown.' }),
  entry('uniquebooks', 'Unique Books House', 'https://www.uniquebookshouse.com', 'catalog', { verification: 'partial', note: 'Public sitemap and /books/slug structured data. Robots-excluded search/API paths are not fetched; discovery is bounded.' }),
  entry('kitabistan', 'Kitabistan', 'https://kitabistan.store', 'catalog', { verification: 'partial', note: 'Public product sitemap and structured product pages. Robots-excluded search/data routes are not fetched; discovery is bounded.' }),
];
export const storeById = new Map(stores.map(s => [s.id, s]));
export function selectedStores(overrides: string[]): string[] {
  const ids = overrides.length ? overrides : stores.filter(s => s.enabled && s.defaultSelected).map(s => s.id);
  for (const id of ids) if (!storeById.get(id)?.enabled) throw new Error(`Unknown or disabled default store: ${id}`);
  return [...new Set(ids)];
}
