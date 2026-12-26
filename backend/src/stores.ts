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
  entry('paramount', 'Paramount Books', 'https://paramountbooks.com.pk', 'discover', { note: 'Backend audit discovered a GET search form, but current robots rules exclude the search route. Not selected by default.' }),
  entry('booksvilla', 'Books Villa', 'https://booksvilla.com.pk', 'shopify', { note: 'Search is robots-excluded; bounded public product sitemap lookup is attempted.' }),
  entry('bookeve', 'Book Eve', 'https://bookeve.pk', 'discover', { defaultSelected: true, priority: 5, verification: 'partial', note: 'WooCommerce product cards provide explicit stock classes. Initial search/detail retrieval succeeded.' }),
  entry('bookberry', 'Bookberry', 'https://www.bookberry.pk', 'discover'),
  entry('gufhtugu', 'Gufhtugu', 'https://gufhtugu.com', 'discover', { note: 'Backend live audit found search excluded by current robots rules. Connector returns robots_denied without fetching that route.' }),
  entry('cbpbook', 'CBPBOOK', 'https://cbpbook.com', 'discover', { defaultSelected: true, priority: 6, verification: 'initial_verified', note: 'Initial live search returned a matching in-stock product. Broader catalogue validation remains ongoing.' }),
  entry('csspoint', 'CSS Point', 'https://csspoint.com', 'discover'),
  entry('kitabshow', 'Kitab Show', 'https://www.kitabshow.com', 'discover', { verification: 'partial', note: 'Backend live audit returned HTTP 429; positive matching unverified.' }),
  entry('onlinebookshop', 'Online Bookshop.Pk', 'https://shop.onlinebookshop.pk', 'shopify'),
  entry('kitabmarkaz-com', 'Kitab Markaz (.com)', 'https://kitabmarkaz.com', 'discover'),
  entry('kitabmarkaz-shop', 'Kitab Markaz (.shop)', 'https://kitabmarkaz.shop', 'shopify'),
  entry('bukhari', 'Bukhari Books', 'https://bukharibooks.com', 'discover', { defaultSelected: true, priority: 8, verification: 'partial', note: 'Initial live Atomic Habits search returned a matching in-stock product. Uses public WooCommerce search and page information.' }),
  entry('kitabain', 'Kitabain', 'https://www.kitabain.com', 'discover', { note: 'Experimental GET-form discovery. Used-copy condition and seller-level stock need validation.' }),
  entry('saeedbookbank', 'Saeed Book Bank', 'https://www.saeedbookbank.com', 'discover', { note: 'Legacy catalogue: only an exposed GET search form is supported; POST-only or JavaScript searches return unsupported.' }),
  entry('oup', 'Oxford University Press Pakistan', 'https://oup.com.pk', 'discover'),
  entry('daastan', 'Daastan', 'https://daastan.com', 'discover'),
  entry('faisalkitabghar', 'Faisal Kitab Ghar', 'https://www.faisalkitabghar.com', 'discover'),
  entry('readings', 'Readings', 'https://readings.com.pk', 'readings', {
    defaultSelected: true, priority: 2, verification: 'partial', note: 'Uses the unauthenticated public catalogue JSON loaded by the storefront, respecting the data host’s policy. Web /search is not fetched. PKR list prices are labelled; final discounts are confirmed at the store.',
  }),
  entry('darussalam', 'Darussalam Pakistan', 'https://darussalam.pk', 'shopify', {
    enabled: false, verification: 'restricted', note: 'Published terms restrict commercial/third-party use without permission. Disabled.',
  }),
];
export const storeById = new Map(stores.map(s => [s.id, s]));
export function selectedStores(overrides: string[]): string[] {
  const ids = overrides.length ? overrides : stores.filter(s => s.enabled && s.defaultSelected).map(s => s.id);
  for (const id of ids) if (!storeById.get(id)?.enabled) throw new Error(`Unknown or disabled default store: ${id}`);
  return [...new Set(ids)];
}
