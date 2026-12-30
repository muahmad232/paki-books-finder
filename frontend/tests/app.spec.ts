import { expect, test, type Page } from "@playwright/test";

const catalog = {
  defaultStoreIds: ["bookcorner", "liberty"],
  stores: [
    {
      id: "bookcorner",
      name: "Book Corner",
      origin: "https://bookcorner.shop",
      enabled: true,
      defaultSelected: true,
      verification: "initial_verified",
    },
    {
      id: "liberty",
      name: "Liberty Books",
      origin: "https://libertybooks.com",
      enabled: true,
      defaultSelected: true,
      verification: "partial",
    },
    {
      id: "readings",
      name: "Readings",
      origin: "https://readings.com.pk",
      enabled: true,
      defaultSelected: false,
      verification: "partial",
    },
  ],
};
const offer = {
  id: "book-1",
  storeId: "bookcorner",
  storeName: "Book Corner",
  title: "Atomic Habits",
  author: "James Clear",
  url: "https://bookcorner.shop/atomic-habits",
  imageUrl: null,
  price: "1199.00",
  currency: "PKR",
  isbn: "9781847941831",
  language: "English",
  binding: "Paperback",
  publisher: null,
  availability: "in_stock",
  availabilityEvidence: null,
  checkedAt: "2026-01-01T00:00:00Z",
  matchScore: 1,
};
const complete = {
  id: "00000000-0000-4000-8000-000000000001",
  query: "Atomic Habits",
  state: "completed",
  createdAt: "2026-01-01T00:00:00Z",
  expiresAt: "2026-01-01T01:00:00Z",
  progress: { total: 2, completed: 2, successful: 1, failed: 1 },
  sources: [
    {
      storeId: "bookcorner",
      status: "matched",
      cached: false,
      matchedOffers: 2,
      availableOffers: 1,
    },
    {
      storeId: "liberty",
      status: "rate_limited",
      cached: false,
      matchedOffers: 0,
      availableOffers: 0,
    },
  ],
  offers: [
    offer,
    {
      ...offer,
      id: "book-2",
      title: "Atomic Habits (Hardback)",
      binding: "Hardback",
      availability: "out_of_stock",
      price: null,
    },
  ],
  coverage: "Partial coverage",
};
async function mock(page: Page) {
  let view: unknown = complete;
  await page.route("**/api/v1/stores", (route) =>
    route.fulfill({ json: catalog }),
  );
  await page.route("**/api/v1/searches", (route) =>
    route.fulfill({
      status: 202,
      json: {
        ...complete,
        state: "running",
        progress: { total: 2, completed: 0, successful: 0, failed: 0 },
        sources: [],
        offers: [],
      },
    }),
  );
  await page.route("**/api/v1/searches/*/events*", (route) =>
    route.fulfill({
      contentType: "text/event-stream",
      body: `event: complete\ndata: ${JSON.stringify(view)}\n\n`,
    }),
  );
  await page.route(/\/api\/v1\/searches\/[^/?]+(?:\?.*)?$/, (route) =>
    route.fulfill({ json: view }),
  );
  return {
    setResults: (snapshot: unknown) => {
      view = snapshot;
    },
  };
}
async function noOverflow(page: Page) {
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth,
    ),
  ).toBeTruthy();
}
test("landing page introduces KitabKhoj and leads into search", async ({
  page,
}, testInfo) => {
  await mock(page);
  const submitted: string[] = [];
  page.on("request", (request) => {
    if (request.method() === "POST") submitted.push(request.url());
  });
  await page.goto("/");
  await expect(
    page.getByRole("heading", { name: /A whole country/ }),
  ).toBeVisible();
  await expect(page.getByRole("searchbox")).toHaveCount(0);
  if (testInfo.project.name === "mobile")
    await page.getByRole("button", { name: "Open navigation" }).click();
  await expect(
    page
      .getByRole("navigation")
      .getByRole("link", { name: "Home", exact: true }),
  ).toHaveAttribute("aria-current", "page");
  if (testInfo.project.name === "mobile")
    await page.getByRole("button", { name: "Close navigation" }).click();
  await noOverflow(page);
  await page.screenshot({
    path: `test-results/landing-${testInfo.project.name}.png`,
    fullPage: true,
  });
  expect(submitted).toEqual([]);
  if (testInfo.project.name === "mobile") {
    await page.setViewportSize({ width: 320, height: 740 });
    await noOverflow(page);
  }
  await page
    .getByRole("link", { name: "Find your next book", exact: true })
    .click();
  await expect(page).toHaveURL(/\/find$/);
  await expect(page.getByRole("searchbox")).toBeVisible();
  await page.goBack();
  await page
    .locator(".reading-path")
    .filter({ hasText: "Atomic Habits" })
    .click();
  await expect(page).toHaveURL(/\/search\?q=Atomic%20Habits/);
  await expect(page.locator(".offer-card")).toHaveCount(2);
});

test("reading room, search, progressive results and stock filters", async ({
  page,
}, testInfo) => {
  await mock(page);
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.goto("/find");
  await expect(
    page.getByRole("heading", { name: /Your next read/ }),
  ).toBeVisible();
  await noOverflow(page);
  await page.screenshot({
    path: `test-results/home-${testInfo.project.name}.png`,
    fullPage: true,
  });
  await page.getByRole("searchbox").fill("Atomic Habits");
  await page.getByRole("button", { name: "Search books" }).click();
  await expect(
    page.getByRole("heading", { name: "Where we found it" }),
  ).toBeVisible();
  await expect(page.getByText("2 of 2 bookstores checked")).toBeVisible();
  await expect(page.locator(".offer-card")).toHaveCount(2);
  await expect(page.getByText("Rs. 1,199")).toBeVisible();
  await expect(page.getByText("1 store couldn’t be checked")).toBeVisible();
  await expect(
    page.getByRole("link", { name: /View at store/ }).first(),
  ).toHaveAttribute("rel", "noopener noreferrer");
  await page.getByLabel("In stock only").check();
  await expect(page.locator(".offer-card")).toHaveCount(1);
  await page.getByLabel("In stock only").uncheck();
  await expect(page.locator(".offer-card")).toHaveCount(2);
  await page.getByLabel("Filter by binding").selectOption("hardcover");
  await expect(page.locator(".offer-card")).toHaveCount(1);
  await expect(page.getByText("Out of stock", { exact: true })).toBeVisible();
  await page.getByText("A note on this search").click();
  await expect(page.getByText("Store is busy")).toBeVisible();
  await noOverflow(page);
  await page.screenshot({
    path: `test-results/search-${testInfo.project.name}.png`,
    fullPage: true,
  });
  expect(errors).toEqual([]);
});
test("navigation, directory and source selection work without overflow", async ({
  page,
}, testInfo) => {
  await mock(page);
  await page.goto("/");
  if (testInfo.project.name === "mobile")
    await page.getByRole("button", { name: "Open navigation" }).click();
  await page
    .getByRole("navigation")
    .getByRole("link", { name: "Bookstores", exact: true })
    .click();
  await expect(
    page.getByRole("heading", { name: "A country full of stories." }),
  ).toBeVisible();
  await expect(page.getByText("Not searchable", { exact: true })).toHaveCount(
    0,
  );
  await expect(
    page.getByRole("heading", { name: "Darussalam Pakistan", exact: true }),
  ).toHaveCount(0);
  await noOverflow(page);
  await page.goto("/search?q=Atomic+Habits");
  await page.getByRole("button", { name: "Choose bookstores" }).click();
  await expect(page.getByLabel("Readings")).toBeEnabled();
  await expect(page.getByLabel("Darussalam Pakistan")).toHaveCount(0);
  await expect(page.getByLabel("Ferozsons")).toHaveCount(0);
  await page.getByLabel("Liberty Books").uncheck();
  await page
    .getByRole("button", { name: "Search 1 bookstore", exact: true })
    .click();
  await expect(page).toHaveURL(/stores=bookcorner/);
  await noOverflow(page);
  await page.goto("/how-it-works");
  await page.getByText("Are the prices and stock guaranteed?").click();
  await expect(page.getByText(/They reflect the information/)).toBeVisible();
  await noOverflow(page);
});
test("new API sources appear in the directory and can be selected for search", async ({
  page,
}) => {
  const control = await mock(page);
  const added = [
    ["kitabx", "KitabX", "https://kitabx.pk"],
    ["booktopia", "Booktopia", "https://booktopia.com.pk"],
    ["studentstore", "StudentStore", "https://studentstore.pk"],
    ["citibooks", "Citi Books", "https://citibooks.org"],
    ["linkshop", "Linkshop", "https://www.linkshop.pk"],
    ["maktaba-danyal", "Maktaba-e-Danyal", "https://maktaba-e-danyal.com"],
    ["jumhoori", "Jumhoori Publications", "https://jumhooripublications.com"],
    ["uniquebooks", "Unique Books House", "https://www.uniquebookshouse.com"],
    ["kitabistan", "Kitabistan", "https://kitabistan.store"],
    ["ilmibookhouse", "Ilmi Book House", "https://www.ilmibookhouse.com"],
  ].map(([id, name, origin]) => ({
    id,
    name,
    origin,
    enabled: true,
    defaultSelected: false,
    verification: "partial",
  }));
  await page.route("**/api/v1/stores", (route) =>
    route.fulfill({
      json: { ...catalog, stores: [...catalog.stores, ...added] },
    }),
  );
  await page.goto("/bookstores");
  for (const store of added)
    await expect(
      page.getByRole("heading", { name: store.name, exact: true }),
    ).toBeVisible();
  await noOverflow(page);
  control.setResults({
    ...complete,
    offers: [
      {
        ...offer,
        storeId: "kitabx",
        storeName: "KitabX",
        url: "https://kitabx.pk/shop/english/atomic-habits/",
      },
    ],
    sources: [{ ...complete.sources[0], storeId: "kitabx" }],
    progress: { total: 1, completed: 1, successful: 1, failed: 0 },
  });
  await page.goto("/search?q=Atomic+Habits");
  await page.getByRole("button", { name: "Choose bookstores" }).click();
  for (const store of added)
    await expect(page.getByLabel(store.name)).toBeEnabled();
  await page.getByLabel("Book Corner").uncheck();
  await page.getByLabel("Liberty Books").uncheck();
  await page.getByLabel("KitabX").check();
  const sent = page.waitForRequest(
    (request) =>
      request.method() === "POST" &&
      request.url().endsWith("/api/v1/searches") &&
      request.postDataJSON().storeIds?.includes("kitabx"),
  );
  await page
    .getByRole("button", { name: "Search 1 bookstore", exact: true })
    .click();
  expect((await sent).postDataJSON().storeIds).toEqual(["kitabx"]);
  await expect(page).toHaveURL(/stores=kitabx/);
  await expect(page.locator(".offer-card")).toHaveCount(1);
  await expect(page.locator(".offer-card")).toContainText("KitabX");
  await noOverflow(page);
});

test("API failures offer retry, never claim no matches", async ({ page }) => {
  await mock(page);
  await page.route("**/api/v1/searches", (route) =>
    route.fulfill({
      status: 503,
      json: { error: { code: "SERVICE_UNAVAILABLE" } },
    }),
  );
  await page.goto("/search?q=Atomic+Habits");
  await expect(page.getByRole("alert")).toContainText(
    "We couldn’t reach the search service",
  );
  await expect(page.getByRole("button", { name: "Try again" })).toBeVisible();
  await expect(
    page.getByText(/No matching listings were returned/),
  ).toHaveCount(0);
  await noOverflow(page);
});
test("a completed search with no matches has an honest empty state", async ({
  page,
}) => {
  await mock(page);
  await page.route("**/api/v1/searches", (route) =>
    route.fulfill({
      status: 202,
      json: {
        ...complete,
        offers: [],
        progress: { total: 2, completed: 2, successful: 2, failed: 0 },
        sources: catalog.stores
          .slice(0, 2)
          .map((s) => ({ storeId: s.id, status: "no_match", cached: false })),
      },
    }),
  );
  await page.goto("/search?q=A+rare+book");
  await expect(
    page.getByText("No matching listings were returned.", { exact: false }),
  ).toBeVisible();
  await expect(page.locator(".offer-card")).toHaveCount(0);
});
test("polling fallback completes when streaming fails", async ({ page }) => {
  await mock(page);
  await page.route("**/api/v1/searches/*/events*", (route) => route.abort());
  await page.route(/\/api\/v1\/searches\/[^/]+$/, (route) =>
    route.fulfill({ json: complete }),
  );
  await page.goto("/search?q=Atomic+Habits");
  await expect(page.locator(".offer-card")).toHaveCount(2, { timeout: 12_000 });
  await expect(page.getByText("2 of 2 bookstores checked")).toBeVisible();
});

test("Readings list prices and unconfirmed stock remain explicit", async ({
  page,
}) => {
  const fixture = await mock(page);
  const returned = {
    ...complete,
    offers: [
      {
        ...offer,
        storeId: "readings",
        storeName: "Readings",
        url: "https://readings.com.pk/book/1393401",
        price: "4295.00",
        metadata: { extraction: "public_storefront_json", priceKind: "list" },
      },
      {
        ...offer,
        id: "unconfirmed",
        storeId: "vanguard",
        storeName: "Vanguard Books",
        availability: "unknown",
      },
    ],
  };
  fixture.setResults(returned);
  await page.route("**/api/v1/searches", (route) =>
    route.fulfill({ status: 202, json: returned }),
  );
  await page.goto("/search?q=Atomic+Habits");
  await expect(
    page.getByText("List price: Rs. 4,295", { exact: true }),
  ).toBeVisible();
  await expect(page.getByLabel("In stock only")).not.toBeChecked();
  await expect(page.locator(".coverage")).not.toHaveAttribute("open");
  await expect(
    page.getByText("Stock unconfirmed", { exact: true }),
  ).toBeVisible();
  await expect(page.locator(".offer-card")).toHaveCount(2);
  await expect(
    page.getByRole("button", { name: "Show all found listings" }),
  ).toHaveCount(0);
  await noOverflow(page);
});

test("formats, language and price filters sync to the API and survive reload", async ({
  page,
}, testInfo) => {
  await mock(page);
  const items = [
    {
      ...offer,
      id: "paper",
      format: "paperback",
      binding: "Paperback",
      price: "500.00",
      language: "English",
    },
    {
      ...offer,
      id: "hard",
      format: "hardcover",
      binding: "Hardcover",
      price: "1500.00",
      language: "English",
    },
    {
      ...offer,
      id: "urdu",
      format: "hardcover",
      binding: "Hardcover",
      price: "700.00",
      language: "Urdu",
    },
    {
      ...offer,
      id: "unknown",
      format: "unknown",
      binding: "T",
      price: "400.00",
      language: "English",
    },
  ];
  const returned = { ...complete, totalOffers: 4, offers: items };
  let posts = 0;
  const views: URL[] = [];
  await page.route("**/api/v1/searches", (route) => {
    posts++;
    return route.fulfill({ status: 202, json: returned });
  });
  await page.route(/\/api\/v1\/searches\/[^/?]+(?:\?.*)?$/, (route) => {
    const url = new URL(route.request().url());
    views.push(url);
    const f = url.searchParams;
    return route.fulfill({
      json: {
        ...returned,
        offers: items.filter(
          (item) =>
            (!f.get("formats") || f.get("formats") === item.format) &&
            (!f.get("language") ||
              f.get("language") === "all" ||
              item.language ===
                (f.get("language") === "ur" ? "Urdu" : "English")) &&
            (!f.has("minPrice") ||
              Number(item.price) >= Number(f.get("minPrice"))) &&
            (!f.has("maxPrice") ||
              Number(item.price) <= Number(f.get("maxPrice"))),
        ),
      },
    });
  });
  await page.goto("/search?q=Atomic+Habits");
  await expect(page.locator(".offer-card")).toHaveCount(4);
  await page.getByLabel("Filter by binding").selectOption("hardcover");
  await expect(page.locator(".offer-card")).toHaveCount(2);
  await page.getByLabel("Filter by language").selectOption("en");
  await expect(page.locator(".offer-card")).toHaveCount(1);
  await expect(page.locator(".format-badge")).toHaveText("Hardcover");
  await page.getByLabel("Minimum price (PKR)").fill("1000");
  await page.getByLabel("Maximum price (PKR)").fill("2000");
  await page.getByRole("button", { name: "Apply price" }).click();
  await expect
    .poll(() =>
      views.some(
        (url) =>
          url.searchParams.get("formats") === "hardcover" &&
          url.searchParams.get("minPrice") === "1000" &&
          url.searchParams.get("language") === "en",
      ),
    )
    .toBeTruthy();
  expect(posts).toBe(1);
  await expect(page).toHaveURL(/format=hardcover/);
  await noOverflow(page);
  await page.screenshot({
    path: "test-results/filters-" + testInfo.project.name + ".png",
    fullPage: true,
  });
  await page.reload();
  await expect(page.getByLabel("Filter by binding")).toHaveValue("hardcover");
  await expect(page.getByLabel("Minimum price (PKR)")).toHaveValue("1000");
  await expect(page.locator(".offer-card")).toHaveCount(1);
  await page
    .getByRole("button", { name: "Clear filters", exact: true })
    .click();
  await expect(page.locator(".offer-card")).toHaveCount(4);
  expect(posts).toBe(2);
  await page.getByLabel("Minimum price (PKR)").fill("2000");
  await page.getByLabel("Maximum price (PKR)").fill("500");
  await page.getByRole("button", { name: "Apply price" }).click();
  await expect(page.getByRole("alert")).toContainText(
    "Minimum price must not exceed maximum price",
  );
  await noOverflow(page);
});
