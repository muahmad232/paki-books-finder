import type { BookFormat, Offer, SearchFilters } from "./types";

export const formatLabels: Record<BookFormat, string> = {
  paperback: "Paperback",
  hardcover: "Hardcover",
  board_book: "Board book",
  spiral_bound: "Spiral-bound",
  ebook: "E-book",
  audiobook: "Audiobook",
  box_set: "Box set",
  other: "Other format",
  unknown: "Format not listed",
};
export function offerFormat(offer: Offer): BookFormat {
  if (offer.format) return offer.format;
  // Compatibility with older API responses. New responses supply a canonical format.
  const raw = (offer.binding ?? "").toLowerCase().replace(/[-_ ]/g, "");
  const aliases: Record<string, BookFormat> = {
    paperback: "paperback",
    softcover: "paperback",
    pb: "paperback",
    hardback: "hardcover",
    hardcover: "hardcover",
    hb: "hardcover",
    hc: "hardcover",
    boardbook: "board_book",
    spiralbound: "spiral_bound",
    ebook: "ebook",
    audiobook: "audiobook",
    boxset: "box_set",
  };
  return aliases[raw] ?? "unknown";
}
export function languageCode(value: string | null): string {
  const raw = (value ?? "").trim().toLowerCase();
  if (!raw) return "unknown";
  if (/^(en(?:[-_][a-z]{2})?|english|انگریزی)$/.test(raw)) return "en";
  if (/^(ur(?:[-_][a-z]{2})?|urdu|اردو)$/.test(raw)) return "ur";
  return "other";
}
export function readFilters(params: URLSearchParams): SearchFilters {
  return {
    stock: params.get("availability") === "in_stock",
    binding: params.get("format") ?? "",
    language: params.get("language") ?? "all",
    store: params.get("store") ?? "",
    sort: params.get("sort") ?? "relevance",
    minPrice: params.has("minPrice")
      ? Number(params.get("minPrice"))
      : undefined,
    maxPrice: params.has("maxPrice")
      ? Number(params.get("maxPrice"))
      : undefined,
  };
}
export function viewFilterParams(filters: SearchFilters): string {
  const params = new URLSearchParams({
    availability: filters.stock ? "in_stock" : "all",
    formats: filters.binding,
    language: filters.language ?? "all",
    sort: filters.sort,
  });
  if (filters.store) params.set("storeId", filters.store);
  if (filters.minPrice !== undefined)
    params.set("minPrice", String(filters.minPrice));
  if (filters.maxPrice !== undefined)
    params.set("maxPrice", String(filters.maxPrice));
  return params.toString();
}
export function requestFilters(filters: SearchFilters) {
  return {
    formats: filters.binding ? [filters.binding] : [],
    language: filters.language ?? "all",
    sort: filters.sort,
    ...(filters.store ? { storeId: filters.store } : {}),
    ...(filters.minPrice !== undefined ? { minPrice: filters.minPrice } : {}),
    ...(filters.maxPrice !== undefined ? { maxPrice: filters.maxPrice } : {}),
  };
}
