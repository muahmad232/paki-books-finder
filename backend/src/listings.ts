import { load } from 'cheerio';
import {
  availability,
  clean,
  digest,
  matchScore,
  priceValue,
  safePublicUrl,
  validIsbn,
} from './normalize.js';
import type { Offer, Store } from './types.js';
import { bindingFormat, formatLabels } from './filters.js';
import { productIdentity, productUrl } from './product-urls.js';

export function baseOffer(store: Store, url: string, title: string): Offer {
  return {
    id: digest(`${store.id}|${url}`),
    storeId: store.id,
    storeName: store.name,
    title,
    author: null,
    url,
    imageUrl: null,
    price: null,
    currency: null,
    isbn: null,
    language: null,
    binding: null,
    publisher: null,
    availability: 'unknown',
    availabilityEvidence: null,
    checkedAt: new Date().toISOString(),
    matchScore: 0,
    metadata: { extraction: 'search_card' },
  };
}

/** Extract only the matching product's own card. Never borrow stock from neighbours. */
export function parseListings(
  html: string,
  store: Store,
  query: string,
  limit: number,
): Offer[] {
  const $ = load(html);
  $(
    'header,footer,nav,.related-products,.recommendations,predictive-search,.predictive-search',
  ).remove();
  const scope = $('main').length ? $('main').first() : $('body');
  const results = new Map<string, Offer>();
  const pageCurrency =
    html.match(
      /Shopify\.currency\s*=\s*\{[^}]*["']active["']\s*:\s*["']([A-Z]{3})["']/,
    )?.[1] ?? null;
  scope
    .find(
      'product-card,.product-item,.product-grid-item,.card-wrapper,.product.type-product,.product-layout,.product-item-info,.grid-view-item,.grid-product,.product-card,.product-block,.product-tile,.grid__item,.hdt-card-product,.product-thumb,.product_card',
    )
    .each((_i, element) => {
      const card = $(element);
      const productPaths = new Set(
        card
          .find('a[href]')
          .filter((_j, e) => !$(e).closest('.stats,.product-author,.author,.card-vendor').length)
          .map((_j, e) => productUrl($(e).attr('href'), store))
          .get()
          .map((url) => productIdentity(url)),
      );
      if (productPaths.size > 1) return;
      const link = card
        .find(
          'a.card-title,a.product-card__link,a.woocommerce-LoopProduct-link,a.hdt-card-product__title,h2 a,h3 a,.name a,.product_title a,.product-name a,a.product-item-link,a[href*="/products/"],a[href*="/product/"]',
        )
        .first();
      const url = productUrl(link.attr('href'), store);
      if (!url) return;
      const heading = card
        .find(
          '.card-title,.product-card__title,.hdt-card-product__title,.product-title,.woocommerce-loop-product__title,.wd-entities-title,.product-item-link,.name a,.product_title a,h2,h3',
        )
        .first();
      const title =
        clean(heading.text()) ||
        clean(link.attr('aria-label')) ||
        clean(link.find('img').attr('alt')) ||
        clean(link.text());
      if (!title) return;
      const result = baseOffer(
        store,
        url,
        title,
      );
      result.imageUrl = safePublicUrl(
        card.find('img').first().attr('src') ??
          card.find('img').first().attr('data-src'),
        store.origin,
        false,
      );
      result.author =
        clean(card.find('.product-author').first().text()) ||
        (store.id === 'linkshop' ? clean(card.find('.stats .stat-1').first().text()).replace(/^Writer:\s*/i, '') : '') ||
        title.match(/\sby\s+(.+)$/i)?.[1] ||
        (store.id === 'liberty'
          ? clean(card.find('.card-vendor').first().text()).replace(
              /^vendor:\s*/i,
              '',
            )
          : '') ||
        null;
      result.isbn = validIsbn(card.attr('data-isbn'));
      const bindingNode = card
        .find('[itemprop="bookFormat"],.book-binding,.product-format,.binding')
        .first();
      result.binding =
        (card.attr('data-binding') ??
          bindingNode.attr('content') ??
          bindingNode.attr('href') ??
          clean(bindingNode.text()).replace(/^binding:\s*/i, '')) ||
        null;
      result.language =
        clean(
          card.find('.product-language,[itemprop="inLanguage"]').first().text(),
        ) || null;
      let bindingVariants: Record<string, unknown>[] = [];
      const stock = card
        .find(
          '.stock,[itemprop="availability"],.sold-out,.badge--sold-out,.product-price__sold-out,.product__availability,.availability,.card__badge',
        )
        .first();
      const explicit =
        stock.attr('content') ?? stock.attr('href') ?? clean(stock.text());
      let evidence = explicit;
      if (availability(evidence) === 'unknown') {
        if (
          card.hasClass('outofstock') ||
          card.hasClass('sold-out') ||
          card.hasClass('product-card--sold-out')
        )
          evidence = 'Out of stock (product card)';
        else if (card.hasClass('instock')) evidence = 'In stock (product card)';
      }
      result.availability = availability(evidence);
      result.availabilityEvidence = evidence || null;
      // Shopify Halo embeds exact variant JSON in each search card, in currency subunits.
      try {
        const data = JSON.parse(card.attr('data-json-product') ?? '{}');
        const variants = Array.isArray(data.variants) ? data.variants : [];
        if (!result.binding && typeof data.bookFormat === 'string')
          result.binding = data.bookFormat;
        if (
          variants.some((variant: Record<string, unknown>) =>
            [
              variant.option1,
              variant.option2,
              variant.option3,
              variant.title,
            ].some((value) => bindingFormat(value) !== 'unknown'),
          )
        )
          bindingVariants = variants.slice(0, 12);
        const known = variants.filter(
          (v: Record<string, unknown>) => typeof v.available === 'boolean',
        );
        if (known.length) {
          const selected = known.filter(
            (v: Record<string, unknown>) => v.available,
          );
          const pool = selected.length ? selected : known;
          const variant = [...pool].sort(
            (a, b) => Number(a.price) - Number(b.price),
          )[0];
          result.availability = selected.length ? 'in_stock' : 'out_of_stock';
          result.availabilityEvidence = selected.length
            ? 'available=true in this card’s variant data'
            : 'All card variants have available=false';
          result.price =
            typeof variant.price === 'number'
              ? priceValue(variant.price / 100)
              : null;
          result.isbn = validIsbn(variant.sku) ?? result.isbn;
          if (variants.length === 1 && variant.id) {
            result.url = `${result.url}?variant=${encodeURIComponent(variant.id)}`;
            result.id = digest(`${store.id}|${result.url}`);
          }
          if (variants.length > 1) result.metadata.priceKind = 'from';
        }
      } catch {
        /* Malformed card data can still use visible, scoped fields. */
      }
      const sale = card
        .find('.price-item--sale:not(.compare-at-price),.price ins .amount,.price-new,.newprice')
        .first();
      const priceNode = sale.length
        ? sale
        : card
            .find(
              '.price__regular .price-item,.price__regular .price,.price .amount,.price-item--regular,.price,.money,hdt-price',
            )
            .first();
      const priceText = clean(priceNode.text());
      if (!result.price) {
        const match = priceText.match(
          /(?:PKR|Rs\.?|₨)\s*([\d,]+(?:\.\d{1,2})?)/i,
        );
        result.price = priceValue(match?.[1]);
        if (/[–—]|\s-\s|price range|from\s/i.test(priceText))
          result.metadata.priceKind = 'from';
      }
      if (
        /PKR|Rs\.?|₨/.test(
          clean(card.find('.price,.card-price,product-price,hdt-price').text()),
        )
      )
        result.currency = 'PKR';
      result.currency ??= pageCurrency;
      // An enabled, variant-bound add button is explicit purchase evidence; a generic link is not.
      if (result.availability === 'unknown') {
        const form = card.find('form[action$="/cart/add"]').first();
        const button = form.find('button[name="add"]:not([disabled]),button[type="submit"]:not([disabled])').filter((_i, e) => /^(?:add|add to cart|add to bag)$/i.test(clean($(e).text()))).first();
        if (
          button.length &&
          form.find('input[name="id"][value]').length &&
          /^(?:add|add to cart|add to bag)$/i.test(clean(button.text()))
        ) {
          result.availability = 'in_stock';
          result.availabilityEvidence =
            'Enabled add-to-cart button for this card’s product variant';
        }
      }
      result.matchScore = matchScore(query, title, result.author, result.isbn);
      if (bindingVariants.length) {
        const canonical = new URL(result.url);
        canonical.search = '';
        for (const variant of bindingVariants) {
          if (!variant.id) continue;
          const format =
            [variant.option1, variant.option2, variant.option3, variant.title]
              .map(bindingFormat)
              .find((value) => value !== 'unknown') ?? 'unknown';
          const purchaseUrl = `${canonical.href}?variant=${encodeURIComponent(String(variant.id))}`;
          const isbn = validIsbn(variant.sku) ?? result.isbn;
          const score = matchScore(query, title, result.author, isbn);
          if (!score) continue;
          const { priceKind: _range, ...metadata } = result.metadata;
          const specific: Offer = {
            ...result,
            id: digest(`${store.id}|${purchaseUrl}`),
            url: purchaseUrl,
            isbn,
            format,
            binding: format === 'unknown' ? null : formatLabels[format],
            price:
              typeof variant.price === 'number'
                ? priceValue(variant.price / 100)
                : null,
            availability:
              typeof variant.available === 'boolean'
                ? variant.available
                  ? 'in_stock'
                  : 'out_of_stock'
                : 'unknown',
            availabilityEvidence:
              typeof variant.available === 'boolean'
                ? `available=${variant.available} for variant ${variant.id}`
                : null,
            matchScore: score,
            metadata: {
              ...metadata,
              bindingSource: 'variant',
              sourceBinding: String(variant.title ?? variant.option1 ?? ''),
            },
          };
          results.set(purchaseUrl, specific);
        }
        results.delete(result.url);
        return;
      }
      if (!result.matchScore) return;
      const key = result.url;
      const existing = results.get(key);
      if (
        !existing ||
        (existing.availability === 'unknown' &&
          result.availability !== 'unknown')
      )
        results.set(key, result);
    });
  const all = [...results.values()];
  const variantPaths = new Set(
    all
      .filter((offer) => offer.metadata.bindingSource === 'variant')
      .map((offer) => productIdentity(offer.url)),
  );
  const sorted = all
    .filter(
      (offer) =>
        !variantPaths.has(productIdentity(offer.url)) ||
        offer.metadata.bindingSource === 'variant',
    )
    .sort(
      (a, b) => b.matchScore - a.matchScore || a.title.length - b.title.length,
    );
  const selectedPaths = [
    ...new Set(sorted.map((offer) => productIdentity(offer.url))),
  ].slice(0, limit);
  return sorted.filter((offer) =>
    selectedPaths.includes(productIdentity(offer.url)),
  );
}

export function parseReadings(
  value: unknown,
  store: Store,
  query: string,
): Offer[] {
  if (!value || typeof value !== 'object') return [];
  const payload = value as Record<string, unknown>;
  const books = Array.isArray(payload.books)
    ? payload.books
    : payload.book
      ? [payload.book]
      : [];
  return books.flatMap((raw: unknown) => {
    if (!raw || typeof raw !== 'object') return [];
    const book = raw as Record<string, unknown>;
    if (!/^\d+$/.test(String(book.Book_Id))) return [];
    const title = clean(
      typeof book.BOOK_TITLE === 'string' ? book.BOOK_TITLE : '',
    );
    const offer = baseOffer(
      store,
      `${store.origin}/book/${book.Book_Id}`,
      title,
    );
    offer.author =
      typeof book.authorName === 'string' ? clean(book.authorName) : null;
    offer.isbn = validIsbn(book.BOOK_ISBN) ?? validIsbn(book.picname);
    if (typeof book.picname === 'string' && /^[\w-]+$/.test(book.picname))
      offer.imageUrl = `https://d9z6htgewkjtb.cloudfront.net/${book.picname}.webp`;
    offer.matchScore = matchScore(query, title, offer.author, offer.isbn);
    if (!title || !offer.matchScore) return [];
    // PAK_PRICE is the displayed PKR list price, NOT the foreign-cover PRICE.
    // Do not invent the store's discount calculation. The frontend labels this as list price.
    offer.price = priceValue(book.PAK_PRICE);
    offer.currency = offer.price ? 'PKR' : null;
    const binding = book.binding ?? book.Binding;
    offer.binding =
      typeof binding === 'string' && !/^[A-Z]{1,2}$/.test(binding)
        ? binding
        : null;
    offer.publisher =
      typeof book.publisherName === 'string' ? book.publisherName : null;
    offer.language =
      book.BOOK_LANGUAGE === 'E'
        ? 'English'
        : book.BOOK_LANGUAGE === 'U'
          ? 'Urdu'
          : null;
    const evidence =
      typeof book.availabilityStatus === 'string'
        ? clean(book.availabilityStatus)
        : '';
    offer.availability = availability(evidence);
    offer.availabilityEvidence = evidence || null;
    offer.metadata = {
      extraction: 'public_storefront_json',
      priceKind: 'list',
      sourceProductId: String(book.Book_Id),
    };
    return [offer];
  });
}
