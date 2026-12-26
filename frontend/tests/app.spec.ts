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
    {
      id: "darussalam",
      name: "Darussalam Pakistan",
      origin: "https://darussalam.pk",
      enabled: false,
      defaultSelected: false,
      verification: "restricted",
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
  await page.route("**/api/v1/searches/*/events", (route) =>
    route.fulfill({
      contentType: "text/event-stream",
      body: `event: complete\ndata: ${JSON.stringify(complete)}\n\n`,
    }),
  );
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
  await expect(page.locator(".offer-card")).toHaveCount(1);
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
  await expect(page.locator(".offer-card")).toHaveCount(1);
  await expect(page.getByText("Rs. 1,199")).toBeVisible();
  await expect(page.getByText("1 store couldn’t be checked")).toBeVisible();
  await expect(
    page.getByRole("link", { name: /View at store/ }),
  ).toHaveAttribute("rel", "noopener noreferrer");
  await page.getByLabel("In stock only").uncheck();
  await expect(page.locator(".offer-card")).toHaveCount(2);
  await page.getByLabel("Filter by binding").selectOption("Hardback");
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
  await expect(page.getByText("Not searchable", { exact: true })).toBeVisible();
  await noOverflow(page);
  await page.goto("/search?q=Atomic+Habits");
  await page.getByRole("button", { name: "Choose bookstores" }).click();
  await expect(page.getByLabel("Readings")).toBeEnabled();
  await expect(page.getByLabel("Darussalam Pakistan")).toBeDisabled();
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
  await page.route("**/api/v1/searches/*/events", (route) => route.abort());
  await page.route(/\/api\/v1\/searches\/[^/]+$/, (route) =>
    route.fulfill({ json: complete }),
  );
  await page.goto("/search?q=Atomic+Habits");
  await expect(page.locator(".offer-card")).toHaveCount(1, { timeout: 12_000 });
  await expect(page.getByText("2 of 2 bookstores checked")).toBeVisible();
});

test("Readings list prices and unconfirmed stock remain explicit", async ({
  page,
}) => {
  await mock(page);
  await page.route("**/api/v1/searches", (route) =>
    route.fulfill({
      status: 202,
      json: {
        ...complete,
        offers: [
          {
            ...offer,
            storeId: "readings",
            storeName: "Readings",
            url: "https://readings.com.pk/book/1393401",
            price: "4295.00",
            metadata: {
              extraction: "public_storefront_json",
              priceKind: "list",
            },
          },
          {
            ...offer,
            id: "unconfirmed",
            storeId: "vanguard",
            storeName: "Vanguard Books",
            availability: "unknown",
          },
        ],
      },
    }),
  );
  await page.goto("/search?q=Atomic+Habits");
  await expect(
    page.getByText("List price: Rs. 4,295", { exact: true }),
  ).toBeVisible();
  await expect(page.locator(".offer-card")).toHaveCount(1);
  await page
    .getByRole("button", { name: "Show all returned listings" })
    .click();
  await expect(
    page.getByText("Stock unconfirmed", { exact: true }),
  ).toBeVisible();
  await expect(page.locator(".offer-card")).toHaveCount(2);
  await noOverflow(page);
});
