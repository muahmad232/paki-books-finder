export interface Store {
  id: string;
  name: string;
  origin: string;
  enabled: boolean;
  defaultSelected: boolean;
  verification: "initial_verified" | "partial" | "experimental" | "restricted";
  note: string;
}
export interface Catalog {
  stores: Store[];
  defaultStoreIds: string[];
}
export interface Offer {
  metadata?: { extraction?: string; priceKind?: string };
  id: string;
  storeId: string;
  storeName: string;
  title: string;
  author: string | null;
  url: string;
  imageUrl: string | null;
  price: string | null;
  currency: string | null;
  isbn: string | null;
  language: string | null;
  binding: string | null;
  publisher: string | null;
  availability:
    | "in_stock"
    | "out_of_stock"
    | "preorder"
    | "backorder"
    | "print_on_demand"
    | "unknown";
  availabilityEvidence: string | null;
  checkedAt: string;
  matchScore: number;
}
export interface Source {
  storeId: string;
  status:
    | "pending"
    | "matched"
    | "no_match"
    | "rate_limited"
    | "robots_denied"
    | "timeout"
    | "unsupported"
    | "error";
  cached: boolean;
  checkedAt: string;
  matchedOffers: number;
  availableOffers: number;
}
export interface SearchSnapshot {
  id: string;
  query: string;
  state: "running" | "completed";
  createdAt: string;
  expiresAt: string;
  progress: {
    total: number;
    completed: number;
    successful: number;
    failed: number;
  };
  sources: Source[];
  offers: Offer[];
  coverage: string;
}
