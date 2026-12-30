export type Availability = 'in_stock' | 'out_of_stock' | 'preorder' | 'backorder' | 'print_on_demand' | 'unknown';
export const BOOK_FORMATS = ['paperback', 'hardcover', 'board_book', 'spiral_bound', 'ebook', 'audiobook', 'box_set', 'other', 'unknown'] as const;
export type BookFormat = typeof BOOK_FORMATS[number];
export interface OfferFilters {
  formats?: BookFormat[]; language?: 'all' | 'en' | 'ur' | 'other' | 'unknown';
  minPrice?: number; maxPrice?: number; storeId?: string;
  sort?: 'relevance' | 'price' | 'price_desc'; availability?: 'in_stock' | 'all';
}
export type ConnectorKind = 'bookcorner' | 'shopify' | 'discover' | 'readings' | 'kitabx' | 'booktopia' | 'opencart' | 'kitabain' | 'faisal' | 'daastan' | 'catalog';
export interface Store {
  id: string; name: string; origin: string; connector: ConnectorKind;
  enabled: boolean; defaultSelected: boolean;
  verification: 'initial_verified' | 'partial' | 'experimental' | 'restricted';
  note: string;
  priority?: number;
  sitemapPaths?: string[];
  categoryPaths?: string[];
  retired?: boolean;
  productData?: 'shopify_ajax';
  listingOnly?: boolean;
}
export interface Offer {
  format?: BookFormat;
  id: string; storeId: string; storeName: string; title: string; author: string | null;
  url: string; imageUrl: string | null; price: string | null; currency: string | null;
  isbn: string | null; language: string | null; binding: string | null; publisher: string | null;
  availability: Availability; availabilityEvidence: string | null;
  checkedAt: string; matchScore: number; metadata: Record<string, unknown>;
}
export type SourceStatus = 'pending' | 'matched' | 'no_match' | 'rate_limited' | 'robots_denied' | 'timeout' | 'unsupported' | 'error';
export interface SourceResult {
  storeId: string; status: SourceStatus; offers: Offer[]; durationMs: number;
  checkedAt: string; cached: boolean; message?: string; retryAt?: string;
}
export interface SearchInput {
  filters?: OfferFilters;
  query: string; storeIds: string[]; availability: 'in_stock' | 'all'; refresh: boolean;
}
export interface SearchJob {
  batchId?: string;
  filters?: OfferFilters;
  id: string; query: string; availability: 'in_stock' | 'all'; state: 'running' | 'completed';
  createdAt: string; expiresAt: string; sources: SourceResult[];
}
export interface SearchTask { jobId: string; storeId: string; query: string; refresh: boolean }
export interface BatchJob {
  id: string; queries: string[]; storeIds: string[]; jobIds: string[];
  cursor: number; createdAt: string; expiresAt: string;
}
export class SourceError extends Error {
  constructor(public readonly status: Exclude<SourceStatus, 'pending' | 'matched' | 'no_match'>, message: string, public readonly retryAt?: string) {
    super(message); this.name = 'SourceError';
  }
}
