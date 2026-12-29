import { load } from 'cheerio';
import { availability, clean, digest, matchScore, priceValue, safePublicUrl, validIsbn } from './normalize.js';
import { SourceError, type Offer, type Store } from './types.js';
import { productIdentity, productUrl } from './product-urls.js';
import { bindingFormat, formatLabels } from './filters.js';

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
  let root = $('[itemtype$="/Product"], .productView-product, .product__info-container, .summary.entry-summary, .product-info-main').first();
  if (store.connector === 'opencart' || store.connector === 'faisal') root = $('h1').first().parent();
  // Journal3 places its h1 outside the product panel. Never read sidebar stock/prices.
  if (store.id === 'linkshop') root = $('.product-info .product-right,.product-info,#product-info').first();
  if (store.connector === 'kitabain') root = $('.bookdtl-wrap').first();
  let detailText = clean((root.length ? root : store.id === 'linkshop' ? $('<div>') : $('h1').parent().parent()).text());
  if (store.connector === 'bookcorner') {
    const documentText = clean($('body').text());
    const start = documentText.indexOf(title);
    detailText = documentText.slice(Math.max(0, start)).split(/about the book|related books|rate this book/i)[0]!.slice(0, 2200);
  }
  const valueAfter = (label: string) => {
    const row = root.find('li').filter((_i, e) => new RegExp(`^${label}\\s*:`, 'i').test(clean($(e).text()))).first();
    if (row.length) return clean(row.text()).replace(new RegExp(`^${label}\\s*:\\s*`, 'i'), '') || null;
    const labels = 'Author|By|Translator|Binding|Pages|ISBN|Categories|Category|Publisher|Share|PKR|Available|ADD TO CART|Book in Cart|Book Language|Condition|Publication Type|No Of Pages|Specification|Release Date|Price|Product Code|Availability';
    const match = detailText.match(new RegExp(`(?:^|\\s)${label}:\\s*(.*?)(?=\\s+(?:${labels})(?::|\\s)|$)`, 'i'));
    return match?.[1] ? clean(match[1]) : null;
  };
  const domAuthor = (valueAfter('Author') ?? (store.connector === 'kitabain' ? valueAfter('By') : null) ?? (clean(root.find('[itemprop="author"], .product-author, .productView-author a').first().text()) || null))?.replace(/\s+View Reviews.*$/i, '') ?? null;
  const domIsbn = validIsbn(valueAfter('ISBN')?.replace(/^ISBN(?:-1[03])?\s*:\s*/i, '') ?? clean($('[itemprop="isbn"]').attr('content') ?? $('[itemprop="isbn"]').text()));
  const bindingNode = root.find('[itemprop="bookFormat"],.book-binding,.product-format').first();
  const domBinding = valueAfter('Binding') ?? bindingNode.attr('content') ?? bindingNode.attr('href') ?? (clean(bindingNode.text()) || null), domPublisher = valueAfter('Publisher');
  const stockElement = root.find('[itemprop="availability"], .stock, .productView-availability').first();
  let domStock = stockElement.attr('content') ?? stockElement.attr('href') ?? clean(stockElement.text());
  if (!domStock) domStock = detailText.match(/Availability\s*:?\s*((?:In|Out of) stock|Sold out|Pre[ -]?order)/i)?.[1] ?? '';
  if (!domStock && store.connector === 'bookcorner') domStock = detailText.match(/\b(OUT OF STOCK|Available)\b/i)?.[1] ?? '';
  const selectedPrice = root.find('.newprice,.price-new,.price ins .amount,.price--on-sale .price-item--sale').first();
  const fallbackPrice = store.connector === 'bookcorner' ? detailText.match(/PKR:\s*([\d,]+(?:\.\d{1,2})?)/i)?.[1] :
    root.find('[itemprop="price"]').attr('content') ?? (clean((selectedPrice.length ? selectedPrice : root.find('.price .amount,.price-item--regular,.product-price,.price').first()).text()) ||
      (['opencart', 'faisal', 'kitabain'].includes(store.connector) ? detailText.match(/(?:Price\s*:?)?\s*(?:Rs\.?|PKR)\s*([\d,]+(?:\.\d{1,2})?)/i)?.[1] : ''));
  const fallbackCurrency = root.find('[itemprop="priceCurrency"]').attr('content') ?? (fallbackPrice && /PKR|Rs\.?|₨/.test(detailText) ? 'PKR' : null);
  const offers: Offer[] = [];
  for (const product of products) {
    const productUrl = safePublicUrl(product.url, url);
    if (product.url && !productUrl) continue;
    if (productUrl && productIdentity(productUrl) !== productIdentity(url)) continue;
    const name = string(product.name) ?? title;
    if (title && matchScore(title, name, null, null) === 0) continue;
    const rawOffers = product.offers;
    const all = Array.isArray(rawOffers) ? rawOffers : Array.isArray(object(rawOffers).offers) ? object(rawOffers).offers as unknown[] : rawOffers ? [rawOffers] : [];
    for (const raw of all.slice(0, 12)) {
      const offer = object(raw); if (offer['@type'] === 'AggregateOffer') continue;
      if (offer.url && !safePublicUrl(offer.url, url)) continue;
      const purchaseUrl = safePublicUrl(offer.url, url) ?? productUrl ?? url;
      if (productIdentity(purchaseUrl) !== productIdentity(url)) continue;
      const namedFormat = bindingFormat(offer.name);
      const sameEdition = namedFormat === 'unknown' || bindingFormat(product.bookFormat) === 'unknown' || namedFormat === bindingFormat(product.bookFormat);
      const isbn = validIsbn(offer.gtin13) ?? (sameEdition ? validIsbn(product.isbn) ?? validIsbn(product.gtin13) ?? validIsbn(product.sku) ?? domIsbn : null);
      const author = person(product.author) ?? domAuthor;
      const evidence = string(offer.availability) ?? (all.length === 1 ? string(product.availability) ?? domStock : '');
      const image = Array.isArray(product.image) ? product.image[0] : product.image;
      const score = matchScore(query, name, author, isbn); if (!score) continue;
      const binding = string(offer.bookFormat) ?? (namedFormat !== 'unknown' ? formatLabels[namedFormat] : all.length === 1 ? string(product.bookFormat) ?? domBinding : null);
      const sharedLink = all.length > 1 && all.filter(value => (safePublicUrl(object(value).url, url) ?? productUrl ?? url) === purchaseUrl).length > 1;
      offers.push({ id: digest(`${store.id}|${purchaseUrl}${sharedLink ? `|edition:${binding ?? string(offer.name) ?? all.indexOf(raw)}` : ''}`), storeId: store.id, storeName: store.name,
        title: name, author, url: purchaseUrl, imageUrl: safePublicUrl(string(image) ?? object(image).url, url, false),
        price: priceValue(offer.price), currency: string(offer.priceCurrency), isbn,
        language: string(product.inLanguage) ?? person(product.inLanguage), binding,
        publisher: person(product.publisher) ?? domPublisher,
        availability: availability(evidence), availabilityEvidence: clean(evidence).slice(0, 240) || null,
        checkedAt: new Date().toISOString(), matchScore: score,
        metadata: { extraction: 'jsonld', sourceProductId: string(product.productID) ?? string(product.sku), ...(store.id === 'oup' ? { priceKind: 'list' } : {}) },
      });
    }
  }
  if (offers.length) return [...new Map(offers.map(o => [o.id, o])).values()];
  // Webx category pages also have h1 headings; only actual structured products are listings.
  if (!title || store.id === 'bookberry' || store.id === 'linkshop' && !root.length) return [];
  const score = matchScore(query, title, domAuthor, domIsbn); if (!score) return [];
  const canonical = productUrl($('link[rel="canonical"]').attr('href') ?? url, store) ?? url;
  if (productIdentity(canonical) !== productIdentity(url)) return [];
  const language = /\(urdu\)|اردو/i.test(title) ? 'ur' : /\bENGLISH\b/.test(detailText) ? 'en' : null;
  return [{ id: digest(`${store.id}|${canonical}`), storeId: store.id, storeName: store.name, title, author: domAuthor,
    url: canonical, imageUrl: safePublicUrl($('meta[property="og:image"]').attr('content'), url, false),
    price: priceValue(fallbackPrice), currency: fallbackCurrency, isbn: domIsbn, language: valueAfter('Book Language') ?? language,
    binding: domBinding, publisher: domPublisher, availability: availability(domStock),
    availabilityEvidence: clean(domStock).slice(0, 240) || null, checkedAt: new Date().toISOString(),
    matchScore: score, metadata: { extraction: 'scoped_html', ...(store.connector === 'kitabain' ? { condition: valueAfter('Condition') } : {}), ...(store.id === 'oup' ? { priceKind: 'list' } : {}) },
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
    const input = form.find('input[type="search"], input[name="s"], input[name="q"], input[name="search"], input[name="keyword"], input[name="search_query"],input[name="search_books"]').first();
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
export function searchCandidates(html: string, store: Store, query: string, limit: number, allowUnmatched = true): { urls: string[]; noResults: boolean } {
  const $ = load(html);
  $('script, style, nav, header, footer, .related-products, .recommendations, predictive-search, .predictive-search').remove();
  const main = $('main').first();
  // React streams resolved server components into hidden S: containers before hydration.
  // Read their anchors/text without executing the retailer's scripts or calling its API.
  const scope = store.connector === 'faisal' ? $('main,div[hidden][id^="S:"]') : main.length ? main : $('body');
  const noResults = /books not found|no (?:products|results|books) (?:were )?found|\b0 results\b|no results for|no products matched|there is no product that matches|no books matching|couldn.t find any books matching/i.test(clean(scope.text()));
  const links = new Map<string, number>();
  scope.find('a[href]').each((_i, element) => {
    const href = productUrl($(element).attr('href'), store); if (!href) return;
    const url = new URL(href);
    const text = clean($(element).text()) || clean($(element).find('img').attr('alt'));
    const score = matchScore(query, text, null, null);
    const canonical = url.href;
    links.set(canonical, Math.max(links.get(canonical) ?? -1, score));
  });
  if (noResults) return { urls: [], noResults: true };
  // A title-only anchor can still match an author/ISBN on its detail page.
  // Candidate ranking is not a claim of a match: parseProduct validates every result.
  return { urls: [...links].filter(([, score]) => allowUnmatched || score > 0).sort((a, b) => b[1] - a[1]).slice(0, limit).map(([url]) => url), noResults: false };
}
