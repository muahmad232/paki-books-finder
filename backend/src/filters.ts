import { z } from 'zod';
import {
  BOOK_FORMATS,
  type BookFormat,
  type Offer,
  type OfferFilters,
} from './types.js';
import { clean } from './normalize.js';

export const formatLabels: Record<BookFormat, string> = {
  paperback: 'Paperback',
  hardcover: 'Hardcover',
  board_book: 'Board book',
  spiral_bound: 'Spiral-bound',
  ebook: 'E-book',
  audiobook: 'Audiobook',
  box_set: 'Box set',
  other: 'Other format',
  unknown: 'Format not listed',
};
export function bindingFormat(value: unknown): BookFormat {
  if (typeof value !== 'string') return 'unknown';
  const text = clean(value)
    .replace(/^https?:\/\/(?:www\.)?schema.org\//i, '')
    .replace(/([a-z])([A-Z])/g, '$1 $2')
    .toLowerCase()
    .replace(/[_-]/g, ' ');
  const found: BookFormat[] = [];
  if (
    /\b(?:paper\s?back|soft\s?(?:cover|back)|mass market paperback|trade paperback)\b|^(?:pb|p\/b|pap)$/.test(
      text,
    )
  )
    found.push('paperback');
  if (/\b(?:hard\s?(?:cover|back)|case\s?bound)\b|^(?:hb|hc|h\/b)$/.test(text))
    found.push('hardcover');
  if (/\bboard\s?book\b/.test(text)) found.push('board_book');
  if (/\b(?:spiral|coil)\s?(?:bound|binding)?\b/.test(text))
    found.push('spiral_bound');
  if (/\be\s?book\b|\bepub\b|^pdf$/.test(text)) found.push('ebook');
  if (/\baudio\s?book\b|^audio cd$/.test(text)) found.push('audiobook');
  if (/\bbox(?:ed)?\s?set\b/.test(text)) found.push('box_set');
  if (found.length === 1) return found[0]!;
  if (found.length > 1) return 'unknown';
  return /\b(?:leather|cloth|flexi)\s?bound\b|^booklet$/.test(text)
    ? 'other'
    : 'unknown';
}
export function formatFromTitle(title: string): BookFormat {
  // Only explicit edition annotations, not words that happen to occur in a title.
  const annotations = [...title.matchAll(/[\[(]([^\])]+)[\])]/g)].map(
    (match) => match[1]!,
  );
  const suffix = title.match(/(?:\s[-–—|]\s|,\s)([^,]+)$/)?.[1];
  if (suffix) annotations.push(suffix);
  const formats = [
    ...new Set(
      annotations.map(bindingFormat).filter((format) => format !== 'unknown'),
    ),
  ];
  return formats.length === 1 ? formats[0]! : 'unknown';
}
export function languageCode(
  value: string | null,
): 'en' | 'ur' | 'other' | 'unknown' {
  const text = clean(value).toLowerCase();
  if (!text) return 'unknown';
  if (/^(?:en(?:[-_][a-z]{2})?|english|انگریزی)$/.test(text)) return 'en';
  if (/^(?:ur(?:[-_][a-z]{2})?|urdu|اردو)$/.test(text)) return 'ur';
  return 'other';
}
export function normalizeOffer(offer: Offer): Offer {
  const explicit = bindingFormat(offer.binding);
  const format =
    offer.format ??
    (explicit !== 'unknown' ? explicit : formatFromTitle(offer.title));
  const language = languageCode(offer.language);
  return {
    ...offer,
    format,
    binding:
      format === 'unknown'
        ? null
        : format === 'other'
          ? clean(offer.binding) || formatLabels.other
          : formatLabels[format],
    language:
      language === 'en'
        ? 'English'
        : language === 'ur'
          ? 'Urdu'
          : offer.language,
    metadata: {
      ...offer.metadata,
      ...(offer.binding ? { sourceBinding: offer.metadata.sourceBinding ?? offer.binding } : {}),
    },
  };
}
const money = z.number().finite().min(0).max(100000000);
export const offerFilterSchema = z
  .object({
    formats: z.array(z.enum(BOOK_FORMATS)).max(BOOK_FORMATS.length).optional(),
    language: z.enum(['all', 'en', 'ur', 'other', 'unknown']).optional(),
    minPrice: money.optional(),
    maxPrice: money.optional(),
    storeId: z.string().min(1).max(60).optional(),
    sort: z.enum(['relevance', 'price', 'price_desc']).optional(),
    availability: z.enum(['in_stock', 'all']).optional(),
  })
  .strict()
  .refine(
    (filters) =>
      filters.minPrice === undefined ||
      filters.maxPrice === undefined ||
      filters.minPrice <= filters.maxPrice,
    {
      message: 'Minimum price must not exceed maximum price',
      path: ['maxPrice'],
    },
  );
export function queryFilters(query: Record<string, unknown>) {
  const mapped: Record<string, unknown> = {};
  for (const key of [
    'formats',
    'language',
    'minPrice',
    'maxPrice',
    'storeId',
    'sort',
    'availability',
  ])
    if (query[key] !== undefined) {
      const value = query[key];
      mapped[key] =
        key === 'formats' && typeof value === 'string'
          ? value
            ? value.split(',')
            : []
          : ['minPrice', 'maxPrice'].includes(key) &&
              typeof value === 'string' &&
              value.trim() !== ''
            ? Number(value)
            : value;
    }
  return offerFilterSchema.safeParse(mapped);
}
export function filterListings(
  offers: Offer[],
  filters: OfferFilters,
): Offer[] {
  const comparable = (offer: Offer) =>
    offer.currency === 'PKR' &&
    offer.price !== null &&
    /^\d+(?:\.\d{1,2})?$/.test(offer.price)
      ? Number(offer.price)
      : null;
  const result = offers.filter((offer) => {
    if (
      filters.availability === 'in_stock' &&
      offer.availability !== 'in_stock'
    )
      return false;
    if (
      filters.formats?.length &&
      !filters.formats.includes(offer.format ?? 'unknown')
    )
      return false;
    if (
      filters.language &&
      filters.language !== 'all' &&
      languageCode(offer.language) !== filters.language
    )
      return false;
    if (filters.storeId && offer.storeId !== filters.storeId) return false;
    const price = comparable(offer);
    return !(
      (filters.minPrice !== undefined || filters.maxPrice !== undefined) &&
      (price === null ||
        (filters.minPrice !== undefined && price < filters.minPrice) ||
        (filters.maxPrice !== undefined && price > filters.maxPrice))
    );
  });
  return result.sort((a, b) => {
    if (filters.sort === 'price' || filters.sort === 'price_desc') {
      const left = comparable(a),
        right = comparable(b);
      if (left === null || right === null)
        return left === right ? 0 : left === null ? 1 : -1;
      return filters.sort === 'price' ? left - right : right - left;
    }
    return b.matchScore - a.matchScore;
  });
}
export function offerFacets(offers: Offer[]) {
  return {
    formats: BOOK_FORMATS.map((value) => ({
      value,
      label: formatLabels[value],
      count: offers.filter((offer) => offer.format === value).length,
    })),
    languages: ['en', 'ur', 'other', 'unknown'].map((value) => ({
      value,
      count: offers.filter((offer) => languageCode(offer.language) === value)
        .length,
    })),
    stores: [
      ...new Map(
        offers.map((offer) => [
          offer.storeId,
          { id: offer.storeId, name: offer.storeName },
        ]),
      ).values(),
    ],
  };
}
