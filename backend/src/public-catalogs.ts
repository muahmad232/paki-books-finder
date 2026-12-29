import { load } from 'cheerio';
import { baseOffer } from './listings.js';
import {
  availability,
  clean,
  matchScore,
  priceValue,
  safePublicUrl,
  validIsbn,
} from './normalize.js';
import { productIdentity, productUrl } from './product-urls.js';
import { bindingFormat, formatLabels } from './filters.js';
import { SourceError, type Offer, type Store } from './types.js';

const record = (value: unknown): Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
const text = (value: unknown): string | null =>
  typeof value === 'string' ? clean(value) || null : null;

/** Shopify's public Ajax Product API; never use aggregate stock for an individual variant. */
export function parseShopifyProduct(
  value: unknown,
  store: Store,
  url: string,
  query: string,
  currency: string | null,
  author: string | null = null,
): Offer[] {
  const data = record(value),
    title = text(data.title),
    handle = text(data.handle);
  const canonical = handle
    ? productUrl(`/products/${encodeURIComponent(handle)}`, store)
    : null;
  const declared =
    data.url === undefined ? canonical : productUrl(data.url, store);
  if (
    !title ||
    !canonical ||
    !declared ||
    productIdentity(canonical) !== productIdentity(url) ||
    productIdentity(declared) !== productIdentity(url) ||
    !Array.isArray(data.variants) ||
    !data.variants.length
  )
    throw new SourceError(
      'unsupported',
      'Public Shopify product JSON did not match the requested product',
    );
  const selected = new URL(url).searchParams.get('variant');
  return data.variants.slice(0, 12).flatMap((raw) => {
    const variant = record(raw),
      id = String(variant.id ?? '');
    if (!/^\d+$/.test(id) || (selected && selected !== id)) return [];
    const purchase = new URL(canonical);
    purchase.searchParams.set('variant', id);
    const offer = baseOffer(store, purchase.href, title);
    offer.author = author;
    offer.isbn = validIsbn(variant.barcode) ?? validIsbn(variant.sku);
    offer.matchScore = matchScore(query, title, author, offer.isbn);
    if (!offer.matchScore) return [];
    const format = bindingFormat(
      [variant.title, variant.option1, variant.option2, variant.option3]
        .filter((value) => typeof value === 'string')
        .join(' '),
    );
    offer.binding = format === 'unknown' ? null : formatLabels[format];
    if (
      typeof variant.price === 'number' &&
      Number.isSafeInteger(variant.price) &&
      variant.price >= 0
    )
      offer.price = priceValue(variant.price / 100);
    offer.currency = currency && /^[A-Z]{3}$/.test(currency) ? currency : null;
    offer.imageUrl = safePublicUrl(
      record(variant.featured_image).src ?? data.featured_image,
      store.origin,
      false,
    );
    if (typeof variant.available === 'boolean') {
      offer.availability = variant.available ? 'in_stock' : 'out_of_stock';
      offer.availabilityEvidence = `available=${variant.available} for Shopify variant ${id}`;
    }
    offer.metadata = {
      extraction: 'shopify_ajax',
      sourceProductId: String(data.id ?? handle),
      sourceVariantId: id,
    };
    return [offer];
  });
}

export function parsePublicCatalog(
  value: unknown,
  store: Store,
  query: string,
  limit: number,
): Offer[] {
  const payload = record(value),
    list = payload[store.connector === 'kitabx' ? 'items' : 'products'];
  if (!Array.isArray(list))
    throw new SourceError(
      'unsupported',
      'Public catalogue response format changed',
    );
  const offers: Offer[] = [];
  let valid = 0;
  for (const raw of list) {
    const item = record(raw),
      title = text(store.connector === 'kitabx' ? item.title : item.name);
    const link =
      store.connector === 'kitabx'
        ? item.url
        : typeof item.slug === 'string' && /^[\p{L}\p{N}_-]+$/u.test(item.slug)
          ? `/product/${encodeURIComponent(item.slug)}`
          : null;
    const url = productUrl(link, store);
    if (!title || !url) continue;
    valid++;
    if (
      item.show_on_website === false ||
      item.is_active === false ||
      item.deleted_at
    )
      continue;
    const offer = baseOffer(store, url, title);
    offer.author = text(record(item.author).name) ?? text(item.author_name);
    offer.isbn = validIsbn(item.isbn);
    offer.matchScore = matchScore(query, title, offer.author, offer.isbn);
    if (!offer.matchScore) continue;
    if (store.connector === 'kitabx') {
      offer.price = priceValue(text(item.price)?.replace(/₨\s*/g, ''));
      offer.imageUrl = safePublicUrl(item.img, store.origin, false);
      if (typeof item.stock === 'boolean') {
        offer.availability = item.stock ? 'in_stock' : 'out_of_stock';
        offer.availabilityEvidence = `stock=${item.stock} in this product's storefront suggestion`;
      }
    } else {
      // company_price is a supplier/internal field, not the price offered to readers.
      offer.price = priceValue(item.selling_price);
      offer.language = text(item.language);
      offer.binding = text(item.binding) ?? text(item.book_format);
      const status = text(item.stock_status) ?? '';
      offer.availability = status === 'low' ? 'in_stock' : availability(status);
      offer.availabilityEvidence = status
        ? `Storefront stock_status=${status}`
        : null;
      offer.imageUrl = safePublicUrl(item.thumbnail_url, store.origin, false);
      offer.metadata.editionType = text(item.type);
    }
    offer.currency = offer.price ? 'PKR' : null;
    offer.metadata.extraction = 'public_storefront_json';
    offers.push(offer);
  }
  if (list.length && !valid)
    throw new SourceError(
      'unsupported',
      'Public catalogue contained no recognized products',
    );
  if (list.length && !offers.length)
    throw new SourceError(
      'unsupported',
      'Bounded storefront suggestions contained no verified match; full catalogue was not searched',
    );
  return offers.sort((a, b) => b.matchScore - a.matchScore).slice(0, limit);
}

/** Daastan returns separate author and book sections; only /book/id links are products. */
export function daastanCandidates(
  html: string,
  store: Store,
  query: string,
  limit: number,
) {
  const $ = load(html);
  const headings = $('h1,h2,h3,h4,strong,b')
    .map((_i, element) => clean($(element).text()))
    .get();
  const recognized =
    (headings.includes('Authors') && headings.includes('Books')) ||
    (/\bAuthors\b/.test($.text()) && /\bBooks\b/.test($.text()));
  const links = new Map<string, number>();
  $('a[href]').each((_i, element) => {
    const link = $(element),
      url = productUrl(link.attr('href'), store);
    if (!url || !/\/book\/\d+$/.test(new URL(url).pathname)) return;
    const score = matchScore(
      query,
      clean(link.text()) || clean(link.find('img').attr('alt')),
      null,
      null,
    );
    links.set(url, Math.max(links.get(url) ?? 0, score));
  });
  if (!recognized)
    throw new SourceError(
      'unsupported',
      'Daastan search response format changed',
    );
  const urls = [...links]
    .sort((a, b) => b[1] - a[1])
    .slice(0, limit)
    .map(([url]) => url);
  // Never report a bounded/mismatched result list as a complete negative.
  return urls;
}
