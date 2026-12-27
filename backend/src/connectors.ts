import type { Config } from './config.js';
import { StoreHttp } from './http.js';
import { discoverSearch, parseProduct, searchCandidates } from './parser.js';
import { parseListings, parseReadings } from './listings.js';
import { sitemapCandidates } from './sitemaps.js';
import { SourceError, type Offer, type Store } from './types.js';

// Public, unauthenticated catalogue host used by Readings' own frontend, observed
// from its published JS. No owner API key, login, cart or account endpoints used.
export const READINGS_DATA_ORIGIN =
  'https://htk3x7p5jf.ap-south-1.awsapprunner.com';

export async function searchStore(
  store: Store,
  query: string,
  http: StoreHttp,
  config: Config,
): Promise<Offer[]> {
  const signal = AbortSignal.timeout(config.PER_STORE_BUDGET_MS);
  if (store.connector === 'readings') {
    const catalog = {
      ...store,
      id: 'readings-public-catalog',
      origin: READINGS_DATA_ORIGIN,
    };
    const data = await http.json(
      catalog,
      `${catalog.origin}/api/search?keyword=${encodeURIComponent(query)}`,
      signal,
    );
    if (
      !data ||
      typeof data !== 'object' ||
      !Array.isArray((data as { books?: unknown }).books)
    )
      throw new SourceError(
        'unsupported',
        'Readings public catalogue format changed',
      );
    return parseReadings(data, store, query)
      .sort(
        (a, b) =>
          b.matchScore - a.matchScore || a.title.length - b.title.length,
      )
      .slice(0, config.MAX_CANDIDATES_PER_STORE);
  }
  let urls: string[] = [],
    cards: Offer[] = [];
  try {
    let searchUrl: string;
    if (store.connector === 'bookcorner')
      searchUrl = `${store.origin}/search/book_title/${encodeURIComponent(query)}?lang=`;
    else if (store.connector === 'shopify')
      searchUrl = `${store.origin}/search?type=product&q=${encodeURIComponent(query)}`;
    else
      searchUrl = discoverSearch(
        await http.html(store, `${store.origin}/`, signal),
        store,
        query,
      );
    const html = await http.html(store, searchUrl, signal);
    cards = parseListings(html, store, query, config.MAX_CANDIDATES_PER_STORE);
    const candidates = searchCandidates(
      html,
      store,
      query,
      config.MAX_CANDIDATES_PER_STORE,
    );
    if (cards.length && cards.every((card) => card.availability !== 'unknown'))
      return cards;
    if (candidates.noResults && !cards.length) return [];
    urls = cards.length
      ? cards
          .filter((card) => card.availability === 'unknown')
          .map((card) => card.url)
      : candidates.urls;
    if (!urls.length && !cards.length)
      throw new SourceError('unsupported', 'No recognized search result cards');
  } catch (error) {
    // Do not switch endpoints to evade a 403, 429 or access challenge.
    if (
      !(error instanceof SourceError) ||
      !['robots_denied', 'unsupported'].includes(error.status) ||
      /challenge/i.test(error.message)
    )
      throw error;
    urls = await sitemapCandidates(store, query, http, config, signal);
  }
  const offers = [...cards];
  let lastError: unknown;
  for (const url of urls) {
    try {
      const verified = parseProduct(
        await http.html(store, url, signal),
        url,
        store,
        query,
      );
      for (const offer of verified) {
        const index = offers.findIndex(
          (card) => card.url === offer.url || (!new URL(card.url).searchParams.has('variant') && new URL(card.url).pathname === new URL(offer.url).pathname),
        );
        if (index < 0) offers.push(offer);
        else {
          const card = offers[index]!;
          offers[index] = {
            ...offer,
            availability:
              offer.availability === 'unknown'
                ? card.availability
                : offer.availability,
            availabilityEvidence:
              offer.availabilityEvidence ?? card.availabilityEvidence,
            metadata: { ...card.metadata, ...offer.metadata },
          };
        }
      }
    } catch (error) {
      lastError = error;
      if (
        error instanceof SourceError &&
        ['rate_limited', 'robots_denied', 'timeout'].includes(error.status)
      )
        break;
    }
  }
  // A failed detail request must never erase verified results from this search.
  if (offers.length)
    return [...new Map(offers.map((offer) => [offer.id, offer])).values()];
  throw (
    lastError ??
    new SourceError(
      'unsupported',
      'No verified matching product could be extracted; catalogue coverage is incomplete',
    )
  );
}
