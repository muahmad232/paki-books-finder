import { describe, expect, it } from "vitest";
import { groupBookstores, validateBookList, type BookCheck } from "./multiBook";
import type { Offer, SearchSnapshot } from "./types";

function offer(
  storeId: string,
  title: string,
  extra: Partial<Offer> = {},
): Offer {
  return {
    id: `${storeId}-${title}`,
    storeId,
    storeName: storeId,
    title,
    author: null,
    url: `https://${storeId}.example/${title}`,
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
    ...extra,
  };
}
function check(query: string, offers: Offer[]): BookCheck {
  return { query, status: "completed", snapshot: { offers } as SearchSnapshot };
}
describe("multi-book matching", () => {
  it("intersects by store, not across stores, and keeps partial matches separate", () => {
    const bundles = groupBookstores([
      check("one", [offer("both", "one"), offer("first", "one")]),
      check("two", [offer("both", "two"), offer("second", "two")]),
    ]);
    expect(
      bundles
        .filter((bundle) => bundle.complete)
        .map((bundle) => bundle.storeId),
    ).toEqual(["both"]);
    expect(bundles.find((bundle) => bundle.storeId === "first")?.matched).toBe(
      1,
    );
  });
  it("does not equate listed, out of stock or unconfirmed with all in stock", () => {
    for (const availability of [
      "unknown",
      "out_of_stock",
      "preorder",
    ] as const) {
      const [bundle] = groupBookstores([
        check("one", [offer("both", "one")]),
        check("two", [offer("both", "two", { availability })]),
      ]);
      expect(bundle.complete).toBe(true);
      expect(bundle.allInStock).toBe(false);
    }
  });
  it("does not count the same product twice and finds alternative distinct matches", () => {
    const common = offer("both", "common");
    expect(
      groupBookstores([check("one", [common]), check("two", [common])])[0]
        .complete,
    ).toBe(false);
    const [bundle] = groupBookstores([
      check("one", [common, offer("both", "alternative")]),
      check("two", [common]),
    ]);
    expect(bundle.complete).toBe(true);
    expect(bundle.offers.map((item) => item?.title)).toEqual([
      "alternative",
      "common",
    ]);
  });
  it("uses in-stock editions when a full in-stock assignment exists", () => {
    const [bundle] = groupBookstores([
      check("one", [
        offer("both", "one", { availability: "unknown" }),
        offer("both", "one-in-stock"),
      ]),
      check("two", [offer("both", "two")]),
    ]);
    expect(bundle.allInStock).toBe(true);
    expect(bundle.offers[0]?.title).toBe("one-in-stock");
  });
  it("excludes unsafe links and does not invent a match for a failed book", () => {
    expect(
      groupBookstores([
        check("one", [offer("both", "one", { url: "javascript:alert(1)" })]),
      ]),
    ).toEqual([]);
    const [bundle] = groupBookstores([
      check("one", [offer("both", "one")]),
      { query: "two", status: "failed", error: "Unavailable" },
    ]);
    expect(bundle.complete).toBe(false);
    expect(bundle.offers[1]).toBeUndefined();
  });
  it("validates list size, every row and normalized duplicates", () => {
    expect(validateBookList(["Atomic Habits", " atomic   habits "])).toContain(
      "different",
    );
    expect(validateBookList(["one", ""])).toContain("every book");
    expect(validateBookList(["one"])).toContain("between");
    expect(validateBookList(Array(21).fill("one"))).toContain("between");
    expect(
      validateBookList(["Atomic Habits", "9780061122415"]),
    ).toBeUndefined();
  });
});
