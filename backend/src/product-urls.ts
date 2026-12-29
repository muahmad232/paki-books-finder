import { safePublicUrl } from './normalize.js';
import type { Store } from './types.js';

/** Code-defined storefront URL shapes, not arbitrary links discovered on a page. */
export function productUrl(input: unknown, store: Store): string | null {
  const safe = safePublicUrl(input, store.origin);
  if (!safe) return null;
  const url = new URL(safe);
  url.pathname = url.pathname.replace(/\/{2,}/g, '/');
  const path = url.pathname;
  if (
    url.searchParams.get('route') === 'product/product' &&
    /^\d+$/.test(url.searchParams.get('product_id') ?? '')
  ) {
    const id = url.searchParams.get('product_id')!;
    url.search = new URLSearchParams({
      route: 'product/product',
      product_id: id,
    }).toString();
    return url.href;
  }
  const standard = /\/(?:products?|books?)\/[^/]+\/?$|\.html$/i.test(path);
  const specific =
    store.connector === 'kitabain'
      ? /^\/booksdetail\/[^/]+\/[^/]+\/?$/.test(path)
      : store.connector === 'kitabx'
        ? /^\/shop\/(?:[^/]+\/)+[^/]+\/?$/.test(path)
        : store.id === 'bookberry'
          ? /^\/(?:[^/]+\/){2,}[^/]+\/?$/.test(path)
          : store.id === 'linkshop'
            ? /^\/[^/]+\/?$/.test(path) &&
              !/\/(?:index\.php|search|all-books|cart|checkout|account|login|register)\/?$/i.test(
                path,
              )
            : false;
  if (!standard && !specific) return null;
  // Keep only edition identity, never search terms or tracking query strings.
  const variant = url.searchParams.get('variant');
  url.search = '';
  if (variant) url.searchParams.set('variant', variant);
  return url.href;
}

export function productIdentity(input: string): string {
  const url = new URL(input);
  return `${url.origin}${url.pathname}${url.searchParams.get('route') === 'product/product' ? `?product_id=${url.searchParams.get('product_id')}` : ''}`;
}
