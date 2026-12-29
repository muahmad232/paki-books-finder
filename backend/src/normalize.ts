import { createHash } from 'node:crypto';
import type { Availability } from './types.js';

export const digest = (input: string) => createHash('sha256').update(input).digest('hex');
export const clean = (input: string | undefined | null) => (input ?? '').replace(/\s+/gu, ' ').trim();
// Cache identities retain punctuation: C++, C# and C must not share a cache entry.
export const searchIdentity = (query: string) => validIsbn(query) ?? clean(query.normalize('NFKC').toLowerCase());
export function normalize(input: string): string {
  return clean(input.normalize('NFKC').toLowerCase().replace(/[يى]/gu, 'ی').replace(/ك/gu, 'ک')
    .replace(/[\u064b-\u065f\u0670\u0640]/gu, '').replace(/[^\p{L}\p{N}\s]/gu, ' '));
}
export function validIsbn(input: unknown): string | null {
  if (typeof input !== 'string' && typeof input !== 'number') return null;
  const value = String(input).replace(/[-\s]/g, '').toUpperCase();
  if (/^\d{13}$/.test(value)) {
    if (!/^97[89]/.test(value)) return null;
    const sum = [...value].reduce((n, c, i) => n + Number(c) * (i % 2 ? 3 : 1), 0);
    return sum % 10 === 0 ? value : null;
  }
  if (/^\d{9}[\dX]$/.test(value)) {
    const sum = [...value].reduce((n, c, i) => n + (c === 'X' ? 10 : Number(c)) * (10 - i), 0);
    if (sum % 11) return null;
    const base = `978${value.slice(0, 9)}`;
    const sum13 = [...base].reduce((n, c, i) => n + Number(c) * (i % 2 ? 3 : 1), 0);
    return base + ((10 - sum13 % 10) % 10);
  }
  return null;
}
export function matchScore(query: string, title: string, author: string | null, isbn: string | null): number {
  const queryIsbn = validIsbn(query);
  if (queryIsbn) return queryIsbn === validIsbn(isbn) ? 1 : 0;
  const q = normalize(query), t = normalize(title), a = normalize(author ?? '');
  if (!q || !t) return 0;
  if (q === t) return 1;
  const tokens = q.split(' '), target = new Set(`${t} ${a}`.split(' '));
  if (tokens.some(token => /^\d+$/.test(token) && !target.has(token))) return 0;
  const ratio = tokens.filter(token => target.has(token)).length / tokens.length;
  return ratio === 1 ? (t.startsWith(`${q} `) ? 0.98 : 0.95) : 0;
}
export function availability(raw: string): Availability {
  const text = raw.toLowerCase().replace(/[_-]/g, ' ');
  if (/outofstock|out of stock|sold out|unavailable|not available/.test(text)) return 'out_of_stock';
  if (/print on demand|printed on demand/.test(text)) return 'print_on_demand';
  if (/preorder|pre order|presale/.test(text)) return 'preorder';
  if (/backorder|back order|on demand|available to order/.test(text)) return 'backorder';
  if (/instock|in stock|^available$/.test(text.trim())) return 'in_stock';
  return 'unknown';
}
export function priceValue(value: unknown): string | null {
  if (typeof value !== 'number' && typeof value !== 'string') return null;
  const text = String(value).replace(/,/g, '').replace(/(?:PKR|Rs\.?|₨)\s*/gi, '').trim();
  const match = text.match(/^(\d+(?:\.\d{1,2})?)(?:\/-)?$/);
  if (!match || !Number.isFinite(Number(match[1])) || Number(match[1]) <= 0) return null;
  return Number(match[1]).toFixed(2);
}
export function safePublicUrl(input: unknown, base: string, sameOrigin = true): string | null {
  if (typeof input !== 'string' || !input) return null;
  try {
    const url = new URL(input, base), origin = new URL(base);
    if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) return null;
    if (sameOrigin && url.origin !== origin.origin) return null;
    if (url.port && !['80', '443'].includes(url.port)) return null;
    url.hash = '';
    for (const key of [...url.searchParams.keys()]) if (/^utm_|^_pos$|^_sid$|^_ss$/i.test(key)) url.searchParams.delete(key);
    return url.href;
  } catch { return null; }
}
