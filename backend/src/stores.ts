import type { ConnectorKind, Store } from './types.js';

const entry = (id: string, name: string, origin: string, connector: ConnectorKind, options: Partial<Store> = {}): Store => ({
  id, name, origin, connector, enabled: true, defaultSelected: false, verification: 'experimental',
  note: 'Connector configured; search, stock accuracy and sustained access are not yet validated.', ...options,
});

export const stores: Store[] = [
  entry('bookcorner', 'Book Corner', 'https://bookcorner.shop', 'bookcorner', {
    defaultSelected: true, verification: 'initial_verified', note: 'Initial HTTP checks passed: two titles, a no-match query, available and sold-out product pages. Not load-tested.',
  }),
  entry('liberty', 'Liberty Books', 'https://libertybooks.com', 'shopify', {
    defaultSelected: true, verification: 'partial', note: 'Product structured data validated. Public search returned HTTP 429 in initial checks; access is conditional.',
  }),
  entry('superbooks', 'SuperBooks', 'https://superbooks.pk', 'shopify', {
    defaultSelected: true, verification: 'partial', note: 'Shopify storefront confirmed. Search/product requests encountered HTTP 429; not a verified live source.',
  }),
  entry('booksturner', 'Books Turner', 'https://booksturner.pk', 'shopify', {
    defaultSelected: true, verification: 'partial', note: 'Shopify search form confirmed; HTTP 429 prevented end-to-end validation.',
  }),
  entry('sangemeel', 'Sang-e-meel', 'https://sangemeel.shop', 'shopify', { defaultSelected: true, verification: 'partial', note: 'Backend live audit returned explicit no-match for Atomic Habits; another query returned HTTP 429. Positive product matching remains unverified.' }),
  entry('ferozsons', 'Ferozsons', 'https://ferozsons.com.pk', 'shopify', { defaultSelected: true, verification: 'partial', note: 'Backend live search audit returned HTTP 429; availability remains unverified.' }),
  entry('vanguard', 'Vanguard Books', 'https://vanguardbooks.com', 'discover', { defaultSelected: true, verification: 'partial', note: 'Backend live search audit returned HTTP 429; availability remains unverified.' }),
  entry('paramount', 'Paramount Books', 'https://paramountbooks.com.pk', 'discover', { note: 'Backend audit discovered a GET search form, but current robots rules exclude the search route. Not selected by default.' }),
  entry('booksvilla', 'Books Villa', 'https://booksvilla.com.pk', 'discover'),
  entry('bookeve', 'Book Eve', 'https://bookeve.pk', 'discover'),
  entry('bookberry', 'Bookberry', 'https://www.bookberry.pk', 'discover'),
  entry('gufhtugu', 'Gufhtugu', 'https://gufhtugu.com', 'discover', { note: 'Backend live audit found search excluded by current robots rules. Connector returns robots_denied without fetching that route.' }),
  entry('cbpbook', 'CBPBOOK', 'https://cbpbook.com', 'discover'),
  entry('csspoint', 'CSS Point', 'https://csspoint.com', 'discover'),
  entry('kitabshow', 'Kitab Show', 'https://www.kitabshow.com', 'discover', { verification: 'partial', note: 'Backend live audit returned HTTP 429; positive matching unverified.' }),
  entry('onlinebookshop', 'Online Bookshop.Pk', 'https://shop.onlinebookshop.pk', 'shopify'),
  entry('kitabmarkaz-com', 'Kitab Markaz (.com)', 'https://kitabmarkaz.com', 'discover'),
  entry('kitabmarkaz-shop', 'Kitab Markaz (.shop)', 'https://kitabmarkaz.shop', 'shopify'),
  entry('bukhari', 'Bukhari Books', 'https://bukharibooks.com', 'discover'),
  entry('kitabain', 'Kitabain', 'https://www.kitabain.com', 'discover', { note: 'Experimental GET-form discovery. Used-copy condition and seller-level stock need validation.' }),
  entry('saeedbookbank', 'Saeed Book Bank', 'https://www.saeedbookbank.com', 'discover', { note: 'Legacy catalogue: only an exposed GET search form is supported; POST-only or JavaScript searches return unsupported.' }),
  entry('oup', 'Oxford University Press Pakistan', 'https://oup.com.pk', 'discover'),
  entry('daastan', 'Daastan', 'https://daastan.com', 'discover'),
  entry('faisalkitabghar', 'Faisal Kitab Ghar', 'https://www.faisalkitabghar.com', 'discover'),
  entry('readings', 'Readings', 'https://readings.com.pk', 'discover', {
    enabled: false, verification: 'restricted', note: 'robots.txt disallows /search; initial product HTML lacked usable stock fields. No automated search connector enabled.',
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
