import type { Config } from './config.js';
import { StoreHttp } from './http.js';
import { discoverSearch, parseProduct, searchCandidates } from './parser.js';
import { SourceError, type Offer, type Store } from './types.js';

export async function searchStore(store: Store, query: string, http: StoreHttp, config: Config): Promise<Offer[]> {
  const signal = AbortSignal.timeout(config.PER_STORE_BUDGET_MS);
  let searchUrl: string;
  if (store.connector === 'bookcorner') searchUrl = `${store.origin}/search/book_title/${encodeURIComponent(query)}?lang=`;
  else if (store.connector === 'shopify') searchUrl = `${store.origin}/search?type=product&q=${encodeURIComponent(query)}`;
  else searchUrl = discoverSearch(await http.html(store, `${store.origin}/`, signal), store, query);
  const html = await http.html(store, searchUrl, signal);
  const { urls, noResults } = searchCandidates(html, store, query, config.MAX_CANDIDATES_PER_STORE);
  if (noResults) return [];
  if (!urls.length) throw new SourceError('unsupported', 'Search page has no recognized result markup or explicit no-results state');
  const offers: Offer[] = []; let productFailures = 0; let lastError: unknown;
  for (const url of urls) {
    try { offers.push(...parseProduct(await http.html(store, url, signal), url, store, query)); }
    catch (error) { productFailures++; lastError = error; if (error instanceof SourceError && ['rate_limited', 'robots_denied', 'timeout'].includes(error.status)) throw error; }
  }
  if (productFailures) throw lastError ?? new SourceError('error', 'Product verification incomplete');
  return [...new Map(offers.map(o => [o.id, o])).values()];
}
