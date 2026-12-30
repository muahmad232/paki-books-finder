import { describe, expect, it } from "vitest";
import { filterOffers, priceLabel, safeUrl } from "./lib";
import type { Offer } from "./types";
import { offerFormat, readFilters, viewFilterParams } from "./filters";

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
  it("shows all returned stock statuses by default and preserves explicit in-stock links", () => {
    const defaults = readFilters(new URLSearchParams());
    expect(defaults.stock).toBe(false);
    expect(
      new URLSearchParams(viewFilterParams(defaults)).get("availability"),
    ).toBe("all");
    const explicit = readFilters(new URLSearchParams("availability=in_stock"));
    expect(explicit.stock).toBe(true);
    expect(
      new URLSearchParams(viewFilterParams(explicit)).get("availability"),
    ).toBe("in_stock");
  });
  it("filters normalized formats and languages without guessing missing formats", () => {
    const items = [
      offer({ id: "hard", binding: "Hardback", language: "ur" }),
      offer({ id: "paper", binding: "Softcover", language: "English" }),
      offer({ id: "unknown", binding: "T", language: null }),
    ];
    expect(offerFormat(items[0])).toBe("hardcover");
    expect(
      filterOffers(items, {
        stock: false,
        store: "",
        binding: "hardcover",
        sort: "relevance",
        language: "ur",
      }).map((offer) => offer.id),
    ).toEqual(["hard"]);
    expect(
      filterOffers(items, {
        stock: false,
        store: "",
        binding: "unknown",
        sort: "relevance",
      }).map((offer) => offer.id),
    ).toEqual(["unknown"]);
  });
  it("applies inclusive PKR price limits without treating unknown prices as zero", () => {
    const items = [
      offer({ id: "cheap", price: "500.00" }),
      offer({ id: "dear", price: "1500.00" }),
      offer({ id: "unknown" }),
      offer({ id: "usd", price: "500.00", currency: "USD" }),
    ];
    expect(
      filterOffers(items, {
        stock: false,
        store: "",
        binding: "",
        sort: "price_desc",
        minPrice: 500,
        maxPrice: 500,
      }).map((offer) => offer.id),
    ).toEqual(["cheap"]);
    expect(
      filterOffers(items, {
        stock: false,
        store: "",
        binding: "",
        sort: "price_desc",
      }).map((offer) => offer.id),
    ).toEqual(["dear", "cheap", "unknown", "usd"]);
  });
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
