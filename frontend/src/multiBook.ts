import type { Offer, SearchSnapshot } from "./types";
import { safeUrl } from "./lib";

export const MAX_BOOKS = 20;
export interface BookCheck {
  query: string;
  status: "queued" | "running" | "completed" | "failed" | "cancelled";
  snapshot?: SearchSnapshot;
  error?: string;
}
export function validateBookList(values: string[]): string | undefined {
  const titles = values.map((value) => value.trim());
  if (titles.length < 2 || titles.length > MAX_BOOKS)
    return `Add between 2 and ${MAX_BOOKS} books.`;
  if (
    titles.some(
      (title) =>
        title.length < 2 ||
        title.length > 240 ||
        /[\u0000-\u001f\u007f]/.test(title),
    )
  )
    return "Enter a title or ISBN between 2 and 240 characters for every book.";
  const unique = new Set(
    titles.map((title) => title.toLocaleLowerCase().replace(/\s+/g, " ")),
  );
  if (unique.size !== titles.length)
    return "Each book should be different. Remove duplicate titles or ISBNs.";
}

export interface StoreBundle {
  storeId: string;
  storeName: string;
  offers: (Offer | undefined)[];
  matched: number;
  allInStock: boolean;
  complete: boolean;
}

// Use a distinct product link for each requested book. A broad match returned
// for two different queries must not count as two books in a complete bundle.
function assign(candidates: Offer[][]): (Offer | undefined)[] {
  const owners = new Map<string, number>();
  const result: (Offer | undefined)[] = Array(candidates.length).fill(
    undefined,
  );
  function visit(index: number, seen: Set<string>): boolean {
    for (const offer of candidates[index]) {
      const url = safeUrl(offer.url)!;
      if (seen.has(url)) continue;
      seen.add(url);
      const previous = owners.get(url);
      if (previous === undefined || visit(previous, seen)) {
        owners.set(url, index);
        result[index] = offer;
        return true;
      }
    }
    return false;
  }
  candidates.forEach((_, index) => visit(index, new Set()));
  return result;
}

export function groupBookstores(checks: BookCheck[]): StoreBundle[] {
  if (!checks.length) return [];
  const stores = new Map<string, string>();
  for (const check of checks)
    for (const offer of check.snapshot?.offers ?? [])
      if (safeUrl(offer.url)) stores.set(offer.storeId, offer.storeName);
  return [...stores]
    .map(([storeId, storeName]) => {
      const candidates = checks.map((check) =>
        (check.snapshot?.offers ?? [])
          .filter((offer) => offer.storeId === storeId && safeUrl(offer.url))
          .sort(
            (a, b) =>
              Number(b.availability === "in_stock") -
                Number(a.availability === "in_stock") ||
              b.matchScore - a.matchScore,
          ),
      );
      const inStock = assign(
        candidates.map((offers) =>
          offers.filter((offer) => offer.availability === "in_stock"),
        ),
      );
      const allInStock = inStock.every(Boolean);
      const offers = allInStock ? inStock : assign(candidates);
      const matched = offers.filter(Boolean).length;
      return {
        storeId,
        storeName,
        offers,
        matched,
        allInStock,
        complete: matched === checks.length,
      };
    })
    .sort(
      (a, b) =>
        Number(b.allInStock) - Number(a.allInStock) ||
        b.matched - a.matched ||
        a.storeName.localeCompare(b.storeName),
    );
}
