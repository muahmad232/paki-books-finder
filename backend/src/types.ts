export type Availability = 'in_stock' | 'out_of_stock' | 'preorder' | 'backorder' | 'print_on_demand' | 'unknown';
export type ConnectorKind = 'bookcorner' | 'shopify' | 'discover' | 'readings';
export interface Store {
  id: string; name: string; origin: string; connector: ConnectorKind;
  enabled: boolean; defaultSelected: boolean;
  verification: 'initial_verified' | 'partial' | 'experimental' | 'restricted';
  note: string;
  priority?: number;
}
export interface Offer {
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
  query: string; storeIds: string[]; availability: 'in_stock' | 'all'; refresh: boolean;
}
export interface SearchJob {
  id: string; query: string; availability: 'in_stock' | 'all'; state: 'running' | 'completed';
  createdAt: string; expiresAt: string; sources: SourceResult[];
}
export interface SearchTask { jobId: string; storeId: string; query: string; refresh: boolean }
export class SourceError extends Error {
  constructor(public readonly status: Exclude<SourceStatus, 'pending' | 'matched' | 'no_match'>, message: string, public readonly retryAt?: string) {
    super(message); this.name = 'SourceError';
  }
}
