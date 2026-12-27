import type { Offer, Source } from "./types";
import type { SearchFilters } from "./types";
import { offerFormat, languageCode } from "./filters";

export function safeUrl(value: string | null | undefined): string | undefined {
  try {
    const url = new URL(value ?? "");
    return ["https:", "http:"].includes(url.protocol) ? url.href : undefined;
  } catch {
    return undefined;
  }
}
export function priceLabel(offer: Pick<Offer, "price" | "currency">): string {
  if (!offer.price || !/^\d+(\.\d+)?$/.test(offer.price) || !offer.currency)
    return "See store for price";
  const amount = Number(offer.price);
  if (!Number.isFinite(amount)) return "See store for price";
  if (offer.currency === "PKR")
    return `Rs. ${amount.toLocaleString("en-PK", { maximumFractionDigits: 2 })}`;
  return `${offer.currency} ${amount.toLocaleString("en-PK", { maximumFractionDigits: 2 })}`;
}
export const availabilityLabels: Record<Offer["availability"], string> = {
  in_stock: "In stock",
  out_of_stock: "Out of stock",
  preorder: "Pre-order",
  backorder: "Backorder",
  print_on_demand: "Print on demand",
  unknown: "Stock unconfirmed",
};
export const sourceLabels: Record<Source["status"], string> = {
  pending: "Checking shelves…",
  matched: "Matches found",
  no_match: "No matches",
  rate_limited: "Store is busy",
  robots_denied: "Search unavailable",
  timeout: "Store took too long",
  unsupported: "Search unavailable",
  error: "Could not check",
};
export function filterOffers(offers: Offer[], filters: SearchFilters): Offer[] {
  const result = offers.filter(
    (o) =>
      (!filters.stock || o.availability === "in_stock") &&
      (!filters.store || o.storeId === filters.store) &&
      (!filters.binding || offerFormat(o) === filters.binding) &&
      (!filters.language ||
        filters.language === "all" ||
        languageCode(o.language) === filters.language) &&
      ((filters.minPrice === undefined && filters.maxPrice === undefined) ||
        (o.currency === "PKR" &&
          o.price !== null &&
          /^\d+(?:\.\d{1,2})?$/.test(o.price) &&
          (filters.minPrice === undefined ||
            Number(o.price) >= filters.minPrice) &&
          (filters.maxPrice === undefined ||
            Number(o.price) <= filters.maxPrice))),
  );
  if (filters.sort === "price" || filters.sort === "price_desc")
    result.sort((a, b) => {
      // Compare only explicitly priced PKR offers; never treat missing prices as free.
      const price = (o: Offer) =>
        o.currency === "PKR" &&
        o.price !== null &&
        /^\d+(\.\d+)?$/.test(o.price)
          ? Number(o.price)
          : Infinity;
      const left = price(a),
        right = price(b);
      if (!Number.isFinite(left) || !Number.isFinite(right))
        return left === right ? 0 : !Number.isFinite(left) ? 1 : -1;
      return filters.sort === "price_desc" ? right - left : left - right;
    });
  else result.sort((a, b) => b.matchScore - a.matchScore);
  return result;
}
