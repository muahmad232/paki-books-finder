import { load } from 'cheerio';
import { availability, clean, digest, matchScore, priceValue, safePublicUrl, validIsbn } from './normalize.js';
import { SourceError, type Offer, type Store } from './types.js';

type JsonObject = Record<string, unknown>;
const object = (v: unknown): JsonObject => v !== null && typeof v === 'object' && !Array.isArray(v) ? v as JsonObject : {};
const string = (v: unknown): string | null => typeof v === 'string' ? clean(v) || null : null;
function person(v: unknown): string | null {
  if (Array.isArray(v)) return v.map(person).filter(Boolean).join(', ') || null;
  return string(v) ?? string(object(v).name);
}
function jsonNodes(value: unknown, depth = 0): JsonObject[] {
  if (depth > 8) return [];
  if (Array.isArray(value)) return value.flatMap(v => jsonNodes(v, depth + 1));
  const node = object(value); if (!Object.keys(node).length) return [];
  return [node, ...jsonNodes(node['@graph'], depth + 1), ...jsonNodes(node.hasVariant, depth + 1)];
}
export function parseProduct(html: string, url: string, store: Store, query: string): Offer[] {
  const $ = load(html); const title = clean($('h1').first().text());
  const products: JsonObject[] = [];
  $('script[type="application/ld+json"]').each((_i, element) => {
    try { for (const node of jsonNodes(JSON.parse($(element).text()))) {
      const type = Array.isArray(node['@type']) ? node['@type'] : [node['@type']];
      if (type.some(t => t === 'Product' || t === 'Book')) products.push(node);
    } } catch { /* Malformed JSON-LD falls back to scoped HTML. */ }
  });
  $('script, style, nav, header, footer, .related, .related-products, .recommendations').remove();
  // DOM textContent does not insert visual block spacing (e.g. </h1><div>Author).
  $('br').replaceWith(' ');
  $('h1,h2,h3,p,div,li,dt,dd,td,th,span,a').append(' ');
  const root = $('[itemtype$="/Product"], .productView-product, .product__info-container, .summary.entry-summary').first();
  let detailText = clean((root.length ? root : $('h1').parent().parent()).text());
  if (store.connector === 'bookcorner') {
    const documentText = clean($('body').text());
    const start = documentText.indexOf(title);
    detailText = documentText.slice(Math.max(0, start)).split(/about the book|related books|rate this book/i)[0]!.slice(0, 2200);
  }
  const valueAfter = (label: string) => {
    const labels = 'Author|Translator|Binding|Pages|ISBN|Categories|Publisher|Share|PKR|Available|ADD TO CART|Book in Cart';
    const match = detailText.match(new RegExp(`(?:^|\\s)${label}:\\s*(.*?)(?=\\s+(?:${labels})(?::|\\s)|$)`, 'i'));
    return match?.[1] ? clean(match[1]) : null;
  };
  const domAuthor = valueAfter('Author') ?? (clean($('[itemprop="author"], .product-author, .productView-author a').first().text()) || null);
  const domIsbn = validIsbn(valueAfter('ISBN') ?? clean($('[itemprop="isbn"]').attr('content') ?? $('[itemprop="isbn"]').text()));
  const bindingNode = root.find('[itemprop="bookFormat"],.book-binding,.product-format').first();
  const domBinding = valueAfter('Binding') ?? bindingNode.attr('content') ?? bindingNode.attr('href') ?? (clean(bindingNode.text()) || null), domPublisher = valueAfter('Publisher');
  const stockElement = root.find('[itemprop="availability"], .stock, .productView-availability').first();
  let domStock = stockElement.attr('content') ?? stockElement.attr('href') ?? clean(stockElement.text());
  if (!domStock) domStock = detailText.match(/Availability:\s*((?:In|Out of) stock|Sold out|Pre[ -]?order)/i)?.[1] ?? '';
  if (!domStock && store.connector === 'bookcorner') domStock = detailText.match(/\b(OUT OF STOCK|Available)\b/i)?.[1] ?? '';
  const fallbackPrice = store.connector === 'bookcorner' ? detailText.match(/PKR:\s*([\d,]+(?:\.\d{1,2})?)/i)?.[1] :
    root.find('[itemprop="price"]').attr('content') ?? clean(root.find('.price ins .amount, .price--on-sale .price-item--sale, .price .amount, .price-item--regular').first().text());
  const fallbackCurrency = root.find('[itemprop="priceCurrency"]').attr('content') ?? (fallbackPrice && /PKR|Rs\.?|₨/.test(detailText) ? 'PKR' : null);
  const offers: Offer[] = [];
  for (const product of products) {
    const productUrl = safePublicUrl(product.url, url);
    if (product.url && !productUrl) continue;
    if (productUrl && new URL(productUrl).pathname !== new URL(url).pathname) continue;
    const name = string(product.name) ?? title;
    if (title && matchScore(title, name, null, null) === 0) continue;
    const rawOffers = product.offers;
    const all = Array.isArray(rawOffers) ? rawOffers : Array.isArray(object(rawOffers).offers) ? object(rawOffers).offers as unknown[] : [rawOffers];
    for (const raw of all.slice(0, 12)) {
      const offer = object(raw); if (offer['@type'] === 'AggregateOffer') continue;
      if (offer.url && !safePublicUrl(offer.url, url)) continue;
      const purchaseUrl = safePublicUrl(offer.url, url) ?? productUrl ?? url;
      if (new URL(purchaseUrl).pathname !== new URL(url).pathname) continue;
      const isbn = validIsbn(product.isbn) ?? validIsbn(offer.gtin13) ?? validIsbn(product.gtin13) ?? validIsbn(product.sku) ?? domIsbn;
      const author = person(product.author) ?? domAuthor;
      const evidence = string(offer.availability) ?? (all.length === 1 ? string(product.availability) ?? domStock : '');
      const image = Array.isArray(product.image) ? product.image[0] : product.image;
      const score = matchScore(query, name, author, isbn); if (!score) continue;
      offers.push({ id: digest(`${store.id}|${purchaseUrl}`), storeId: store.id, storeName: store.name,
        title: name, author, url: purchaseUrl, imageUrl: safePublicUrl(string(image) ?? object(image).url, url, false),
        price: priceValue(offer.price), currency: string(offer.priceCurrency), isbn,
        language: string(product.inLanguage) ?? person(product.inLanguage), binding: string(offer.bookFormat) ?? string(product.bookFormat) ?? domBinding,
        publisher: person(product.publisher) ?? domPublisher,
        availability: availability(evidence), availabilityEvidence: clean(evidence).slice(0, 240) || null,
        checkedAt: new Date().toISOString(), matchScore: score,
        metadata: { extraction: 'jsonld', sourceProductId: string(product.productID) ?? string(product.sku) },
      });
    }
  }
  if (offers.length) return [...new Map(offers.map(o => [o.id, o])).values()];
  if (!title) return [];
  const score = matchScore(query, title, domAuthor, domIsbn); if (!score) return [];
  const canonical = safePublicUrl($('link[rel="canonical"]').attr('href'), url) ?? url;
  if (new URL(canonical).pathname !== new URL(url).pathname) return [];
  const language = /\(urdu\)|اردو/i.test(title) ? 'ur' : /\bENGLISH\b/.test(detailText) ? 'en' : null;
  return [{ id: digest(`${store.id}|${canonical}`), storeId: store.id, storeName: store.name, title, author: domAuthor,
    url: canonical, imageUrl: safePublicUrl($('meta[property="og:image"]').attr('content'), url, false),
    price: priceValue(fallbackPrice), currency: fallbackCurrency, isbn: domIsbn, language,
    binding: domBinding, publisher: domPublisher, availability: availability(domStock),
    availabilityEvidence: clean(domStock).slice(0, 240) || null, checkedAt: new Date().toISOString(),
    matchScore: score, metadata: { extraction: 'scoped_html' },
  }];
}
export function discoverSearch(html: string, store: Store, query: string): string {
  const $ = load(html);
  if ($('script[src*="shopify"], link[href*="cdn.shopify.com"]').length || /Shopify\.shop\s*=/.test(html)) {
    return `${store.origin}/search?type=product&q=${encodeURIComponent(query)}`;
  }
  let found: string | null = null;
  $('form').each((_i, element) => {
    if (found) return;
    const form = $(element); if ((form.attr('method') ?? 'get').toLowerCase() !== 'get') return;
    const input = form.find('input[type="search"], input[name="s"], input[name="q"], input[name="search"], input[name="keyword"], input[name="search_query"]').first();
    const name = input.attr('name'); if (!name) return;
    const action = safePublicUrl(form.attr('action') || '/', store.origin); if (!action) return;
    const url = new URL(action);
    if (/login|account|checkout|cart|admin|subscribe|contact|register/i.test(url.pathname)) return;
    form.find('input[type="hidden"][name]').each((_j, hidden) => {
      const key = $(hidden).attr('name')!; if (!/token|nonce|csrf|password/i.test(key)) url.searchParams.set(key, $(hidden).attr('value') ?? '');
    });
    url.searchParams.set(name, query); found = url.href;
  });
  if (!found) throw new SourceError('unsupported', 'No supported public GET search form found; dedicated connector required');
  return found;
}
export function searchCandidates(html: string, store: Store, query: string, limit: number): { urls: string[]; noResults: boolean } {
  const $ = load(html);
  $('script, style, nav, header, footer, .related-products, .recommendations, predictive-search, .predictive-search').remove();
  const main = $('main').first(); const scope = main.length ? main : $('body');
  const noResults = /books not found|no (?:products|results|books) (?:were )?found|0 results|no results for|no products matched/i.test(clean(scope.text()));
  const links = new Map<string, number>();
  scope.find('a[href]').each((_i, element) => {
    const href = safePublicUrl($(element).attr('href'), store.origin); if (!href) return;
    const url = new URL(href);
    if (!/\/(?:products?|book)\/[^/]+\/?$|\.html$/i.test(url.pathname) || /\/collections\/.*\/products\//.test(url.pathname)) return;
    const text = clean($(element).text()) || clean($(element).find('img').attr('alt'));
    const score = matchScore(query, text, null, null);
    const canonical = `${url.origin}${url.pathname}`;
    links.set(canonical, Math.max(links.get(canonical) ?? -1, score));
  });
  if (noResults) return { urls: [], noResults: true };
  return { urls: [...links].sort((a, b) => b[1] - a[1]).slice(0, limit).map(([url]) => url), noResults: false };
}
