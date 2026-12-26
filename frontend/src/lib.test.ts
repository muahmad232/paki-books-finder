import { describe, expect, it } from "vitest";
import { filterOffers, priceLabel, safeUrl } from "./lib";
import type { Offer } from "./types";

function offer(overrides: Partial<Offer>): Offer {
  return {
    id: "one",
    storeId: "bookcorner",
    storeName: "Book Corner",
    title: "A book",
    author: null,
    url: "https://bookcorner.shop/book",
    imageUrl: null,
    price: null,
    currency: "PKR",
    isbn: null,
    language: null,
    binding: null,
    publisher: null,
    availability: "in_stock",
    availabilityEvidence: null,
    checkedAt: "2026-01-01T00:00:00Z",
    matchScore: 1,
    ...overrides,
  };
}
describe("store listings", () => {
  it("allows only absolute HTTP(S) retailer links", () => {
    expect(safeUrl("javascript:alert(1)")).toBeUndefined();
    expect(safeUrl("data:text/html,test")).toBeUndefined();
    expect(safeUrl("/relative")).toBeUndefined();
    expect(safeUrl("https://bookcorner.shop/book")).toBe(
      "https://bookcorner.shop/book",
    );
  });
  it("does not turn missing or invalid prices into free books", () => {
    expect(priceLabel(offer({}))).toBe("See store for price");
    expect(priceLabel(offer({ price: "oops" }))).toBe("See store for price");
    expect(priceLabel(offer({ price: "100", currency: null }))).toBe(
      "See store for price",
    );
    expect(priceLabel(offer({ price: "1199.00" }))).toBe("Rs. 1,199");
  });
  it("never counts unconfirmed stock as available", () => {
    const items = [
      offer({ id: "available" }),
      offer({ id: "unknown", availability: "unknown" }),
      offer({ id: "sold", availability: "out_of_stock" }),
    ];
    expect(
      filterOffers(items, {
        stock: true,
        store: "",
        binding: "",
        sort: "relevance",
      }).map((o) => o.id),
    ).toEqual(["available"]);
    expect(
      filterOffers(items, {
        stock: false,
        store: "",
        binding: "",
        sort: "relevance",
      }),
    ).toHaveLength(3);
  });
  it("keeps unknown prices and other currencies after comparable PKR prices", () => {
    const items = [
      offer({ id: "unknown" }),
      offer({ id: "usd", price: "1", currency: "USD" }),
      offer({ id: "costly", price: "2000" }),
      offer({ id: "cheap", price: "1000" }),
    ];
    expect(
      filterOffers(items, {
        stock: false,
        store: "",
        binding: "",
        sort: "price",
      }).map((o) => o.id),
    ).toEqual(["cheap", "costly", "unknown", "usd"]);
    expect(items[0].id).toBe("unknown");
  });
});
