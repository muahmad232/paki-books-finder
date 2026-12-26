import type { Offer, Source } from "./types";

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
export function filterOffers(
  offers: Offer[],
  filters: { stock: boolean; store: string; binding: string; sort: string },
): Offer[] {
  const result = offers.filter(
    (o) =>
      (!filters.stock || o.availability === "in_stock") &&
      (!filters.store || o.storeId === filters.store) &&
      (!filters.binding || o.binding === filters.binding),
  );
  if (filters.sort === "price")
    result.sort((a, b) => {
      // Compare only explicitly priced PKR offers; never treat missing prices as free.
      const price = (o: Offer) =>
        o.currency === "PKR" &&
        o.price !== null &&
        /^\d+(\.\d+)?$/.test(o.price)
          ? Number(o.price)
          : Infinity;
      return price(a) - price(b);
    });
  else result.sort((a, b) => b.matchScore - a.matchScore);
  return result;
}
