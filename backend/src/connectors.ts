import type { Config } from './config.js';
import { StoreHttp } from './http.js';
import { discoverSearch, parseProduct, searchCandidates } from './parser.js';
import { parseListings, parseReadings } from './listings.js';
import { sitemapCandidates, categoryCandidates } from './sitemaps.js';
import {
  daastanCandidates,
  parsePublicCatalog,
  parseShopifyProduct,
} from './public-catalogs.js';
import { productIdentity } from './product-urls.js';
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
  if (!store.enabled)
    throw new SourceError(
      'unsupported',
      'Source is disabled; no retailer request was made',
    );
  const signal = AbortSignal.timeout(config.PER_STORE_BUDGET_MS);
  if (store.connector === 'kitabx' || store.connector === 'booktopia') {
    const path =
      store.connector === 'kitabx' ? '/wp-json/kitabx/v1/suggest' : '/search';
    return parsePublicCatalog(
      await http.json(
        store,
        `${store.origin}${path}?q=${encodeURIComponent(query)}`,
        signal,
      ),
      store,
      query,
      config.MAX_CANDIDATES_PER_STORE,
    );
  }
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
  let pageCurrency: string | null = null;
  if (store.connector === 'daastan') {
    urls = daastanCandidates(
      await http.postSearch(store, query, signal),
      store,
      query,
      config.MAX_CANDIDATES_PER_STORE,
    );
    if (!urls.length) return [];
  } else if (store.connector === 'catalog') {
    urls = store.categoryPaths?.length
      ? await categoryCandidates(store, query, http, config, signal)
      : await sitemapCandidates(store, query, http, config, signal);
  } else {
    try {
      let searchUrl: string;
      if (store.connector === 'bookcorner')
        searchUrl = `${store.origin}/search/book_title/${encodeURIComponent(query)}?lang=`;
      else if (store.connector === 'shopify')
        searchUrl = `${store.origin}/search?type=product&q=${encodeURIComponent(query)}`;
      else if (store.connector === 'kitabain')
        searchUrl = `${store.origin}/searchbooks/all?search_books=${encodeURIComponent(query)}`;
      else if (store.connector === 'opencart')
        searchUrl = `${store.origin}/index.php?route=product/search&search=${encodeURIComponent(query)}`;
      else if (store.connector === 'faisal')
        searchUrl = `${store.origin}/search?q=${encodeURIComponent(query)}`;
      else if (store.id === 'citibooks' || store.id === 'jumhoori')
        searchUrl = `${store.origin}/?s=${encodeURIComponent(query)}&post_type=product`;
      else
        searchUrl = discoverSearch(
          await http.html(store, `${store.origin}/`, signal),
          store,
          query,
        );
      const html = await http.html(store, searchUrl, signal);
      pageCurrency =
        html.match(
          /Shopify\.currency\s*=\s*\{[^}]*["']active["']\s*:\s*["']([A-Z]{3})["']/,
        )?.[1] ?? null;
      cards = parseListings(
        html,
        store,
        query,
        config.MAX_CANDIDATES_PER_STORE,
      );
      const candidates = searchCandidates(
        html,
        store,
        query,
        config.MAX_CANDIDATES_PER_STORE,
      );
      if (
        cards.length &&
        (store.listingOnly ||
          cards.every((card) => card.availability !== 'unknown'))
      )
        return cards;
      if (candidates.noResults && !cards.length) return [];
      urls = cards.length
        ? cards
            .filter((card) => card.availability === 'unknown')
            .map((card) => card.url)
        : candidates.urls;
      if (!urls.length && !cards.length)
        throw new SourceError(
          'unsupported',
          'No recognized search result cards',
        );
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
  }
  const offers = [...cards];
  let lastError: unknown;
  for (const url of urls) {
    try {
      const original = offers.find(
        (card) => productIdentity(card.url) === productIdentity(url),
      );
      let verified: Offer[];
      if (store.productData === 'shopify_ajax') {
        const target = new URL(url);
        if (!/^\/products\/[^/]+\/?$/.test(target.pathname))
          throw new SourceError(
            'unsupported',
            'Unexpected Shopify product URL',
          );
        target.pathname = target.pathname.replace(/\/$/, '') + '.js';
        target.search = '';
        verified = parseShopifyProduct(
          await http.json(store, target.href, signal),
          store,
          url,
          query,
          original?.currency ?? pageCurrency,
          original?.author ?? null,
        );
      } else
        verified = parseProduct(
          await http.html(store, url, signal),
          url,
          store,
          query,
        );
      // One detail page may carry several editions at the same purchase URL.
      if (
        verified.length > 1 &&
        original &&
        !new URL(original.url).searchParams.has('variant')
      )
        offers.splice(offers.indexOf(original), 1);
      for (const offer of verified) {
        const index = offers.findIndex(
          (card) =>
            card.id === offer.id ||
            (verified.length === 1 &&
              !new URL(card.url).searchParams.has('variant') &&
              productIdentity(card.url) === productIdentity(offer.url)),
        );
        if (index < 0) offers.push(offer);
        else {
          const card = offers[index]!;
          offers[index] = {
            ...offer,
            author: offer.author ?? card.author,
            isbn: offer.isbn ?? card.isbn,
            binding: offer.binding ?? card.binding,
            language: offer.language ?? card.language,
            imageUrl: offer.imageUrl ?? card.imageUrl,
            price: offer.price ?? card.price,
            currency: offer.currency ?? card.currency,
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
