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
      verification: "partial",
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
  id: "one",
  storeId: "bookcorner",
  storeName: "Book Corner",
  title: "Atomic Habits",
  author: "James Clear",
  url: "https://bookcorner.shop/book/atomic-habits",
  imageUrl: null,
  price: "1200.00",
  currency: "PKR",
  isbn: null,
  binding: "Paperback",
  language: "English",
  publisher: null,
  availability: "in_stock",
  availabilityEvidence: "Available",
  checkedAt: "2026-01-01T00:00:00Z",
  matchScore: 1,
};
const complete = {
  id: "00000000-0000-4000-8000-000000000001",
  query: "Atomic Habits",
  state: "completed",
  createdAt: "2026-01-01T00:00:00Z",
  expiresAt: "2026-01-01T01:00:00Z",
  totalOffers: 2,
  progress: { total: 2, completed: 2, successful: 2, failed: 0 },
  sources: [
    {
      storeId: "bookcorner",
      status: "matched",
      matchedOffers: 1,
      availableOffers: 1,
      cached: false,
    },
    {
      storeId: "liberty",
      status: "matched",
      matchedOffers: 1,
      availableOffers: 0,
      cached: false,
    },
  ],
  offers: [
    offer,
    {
      ...offer,
      id: "two",
      storeId: "liberty",
      storeName: "Liberty Books",
      availability: "unknown",
      binding: null,
    },
  ],
};
const running = {
  ...complete,
  state: "running",
  offers: [],
  totalOffers: 0,
  progress: { total: 2, completed: 0, successful: 0, failed: 0 },
  sources: [],
};
async function setup(page: Page) {
  await page.route("**/api/v1/stores", (route) =>
    route.fulfill({ json: catalog }),
  );
  await page.route("**/api/v1/searches", (route) =>
    route.fulfill({ status: 202, json: complete }),
  );
  await page.route("**/api/v1/searches/*/events*", (route) =>
    route.fulfill({
      contentType: "text/event-stream",
      body: `event: complete\ndata: ${JSON.stringify(complete)}\n\n`,
    }),
  );
  await page.route(/\/api\/v1\/searches\/[^/?]+(?:\?.*)?$/, (route) =>
    route.fulfill({ json: complete }),
  );
}
async function noOverflow(page: Page) {
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBeTruthy();
}

for (const path of ["/find", "/search"]) {
  test(`opening the picker reloads a failed initial catalog on ${path}`, async ({
    page,
  }) => {
    let recovered = false;
    await page.route("**/api/v1/stores", (route) =>
      recovered
        ? route.fulfill({ json: catalog })
        : route.abort("connectionrefused"),
    );
    await page.goto(path);
    // Wait until the initial request has failed before simulating API recovery.
    if (path === "/find") {
      await expect(
        page.getByRole("button", { name: "Reconnect" }),
      ).toBeVisible();
    } else {
      await page.getByRole("button", { name: "Choose bookstores" }).click();
      await expect(
        page
          .getByRole("region", { name: "Choose bookstores" })
          .getByRole("alert"),
      ).toBeVisible();
      await page
        .getByRole("button", { name: "Close bookstore selection" })
        .click();
    }
    recovered = true;
    await page.getByRole("button", { name: "Choose bookstores" }).click();
    const picker = page.getByRole("region", { name: "Choose bookstores" });
    await expect(picker.getByLabel("Book Corner")).toBeChecked();
    await expect(picker.getByRole("alert")).toHaveCount(0);
  });

  test(`bookstore picker recovers from an unavailable API on ${path}`, async ({
    page,
  }) => {
    let recovered = false;
    let successfulRequests = 0;
    await page.route("**/api/v1/stores", (route) => {
      if (!recovered)
        return route.fulfill({ status: 503, body: "Service unavailable" });
      successfulRequests++;
      return route.fulfill({ json: catalog });
    });
    await page.goto(path);
    await page.getByRole("button", { name: "Choose bookstores" }).click();
    const picker = page.getByRole("region", { name: "Choose bookstores" });
    await expect(picker.getByRole("alert")).toContainText(
      "couldn’t load the bookstore list",
    );
    await expect(picker.getByText("Loading bookstores…")).toHaveCount(0);
    await noOverflow(page);
    recovered = true;
    await picker.getByRole("button", { name: "Retry bookstores" }).click();
    await expect(picker.getByLabel("Book Corner")).toBeChecked();
    await expect(picker.getByRole("alert")).toHaveCount(0);
    expect(successfulRequests).toBe(1);
  });
}

test("bookstore picker times out a stalled request and can retry", async ({
  page,
}) => {
  await page.clock.install();
  let recovered = false;
  let requests = 0;
  await page.route("**/api/v1/stores", (route) => {
    requests++;
    if (recovered) return route.fulfill({ json: catalog });
    // Keep requests pending to reproduce an unresponsive service, including
    // React StrictMode's initial effect re-run.
  });
  await page.goto("/find");
  await page.getByRole("button", { name: "Choose bookstores" }).click();
  const picker = page.getByRole("region", { name: "Choose bookstores" });
  await expect(picker.getByRole("status")).toContainText("Loading bookstores");
  await expect.poll(() => requests).toBeGreaterThan(0);
  await page.clock.fastForward(15_000);
  await expect(picker.getByRole("alert")).toContainText("took too long");
  recovered = true;
  await picker.getByRole("button", { name: "Retry bookstores" }).click();
  await expect(picker.getByLabel("Book Corner")).toBeChecked();
});

test("bookstores can be chosen and cancelled before the first search request", async ({
  page,
}, testInfo) => {
  await setup(page);
  const posts: unknown[] = [];
  page.on("request", (request) => {
    if (request.method() === "POST") posts.push(request.postDataJSON());
  });
  await page.goto("/find");
  if (testInfo.project.name === "mobile")
    await page.setViewportSize({ width: 320, height: 740 });
  await page.getByRole("button", { name: "Choose bookstores" }).click();
  await page.getByLabel("Liberty Books").uncheck();
  await page.getByRole("button", { name: "Cancel", exact: true }).click();
  await page.getByRole("button", { name: "Choose bookstores" }).click();
  await expect(page.getByLabel("Liberty Books")).toBeChecked();
  await page.getByLabel("Book Corner").uncheck();
  await page.getByLabel("Liberty Books").uncheck();
  await page.getByLabel("Readings").check();
  await noOverflow(page);
  await page.screenshot({
    path: `test-results/presearch-${testInfo.project.name}.png`,
    fullPage: true,
  });
  await page
    .getByRole("button", { name: "Use 1 bookstore", exact: true })
    .click();
  await expect(page).toHaveURL(/\/find\?stores=readings/);
  expect(posts).toEqual([]);
  await page.getByRole("searchbox").fill("Atomic Habits");
  const sent = page.waitForRequest(
    (request) =>
      request.method() === "POST" && request.url().endsWith("/api/v1/searches"),
  );
  await page.getByRole("button", { name: "Search books", exact: true }).click();
  expect((await sent).postDataJSON()).toMatchObject({
    query: "Atomic Habits",
    storeIds: ["readings"],
    availability: "all",
  });
  await expect(page.locator(".offer-card")).toHaveCount(2);
});

test("unconfirmed listings appear automatically without opening the search note", async ({
  page,
}) => {
  await setup(page);
  await page.goto("/search?q=Atomic+Habits");
  await expect(page.locator(".offer-card")).toHaveCount(2);
  await expect(
    page.getByText("Stock unconfirmed", { exact: true }),
  ).toBeVisible();
  await expect(page.locator(".listing-summary")).toContainText(
    "2 listings found",
  );
  await expect(page.locator(".coverage")).not.toHaveAttribute("open");
  await expect(
    page.getByRole("button", { name: /Show all.*listings/ }),
  ).toHaveCount(0);
  await noOverflow(page);
});

test("hidden matches are explained above the results and can be shown without another search", async ({
  page,
}) => {
  await setup(page);
  let posts = 0;
  page.on("request", (request) => {
    if (request.method() === "POST") posts++;
  });
  await page.goto("/search?q=Atomic+Habits&format=audiobook");
  await expect(
    page.getByText("Books were found, but your filters hide them."),
  ).toBeVisible();
  await expect(page.locator(".listing-summary")).toContainText(
    "2 listings found",
  );
  await expect(page.locator(".listing-summary")).toContainText(
    "0 shown; 2 hidden",
  );
  await expect(page.locator(".coverage")).not.toHaveAttribute("open");
  await page.getByRole("button", { name: "Show all found listings" }).click();
  await expect(page.locator(".offer-card")).toHaveCount(2);
  expect(posts).toBe(1);
});

test("cancel stops live updates and polling, preserves results, and allows the same search to start again", async ({
  page,
}, testInfo) => {
  await setup(page);
  let posts = 0,
    polls = 0;
  await page.route("**/api/v1/searches", (route) => {
    posts++;
    return route.fulfill({ status: 202, json: running });
  });
  const partial = {
    ...complete,
    state: "running",
    totalOffers: 1,
    offers: [offer],
    progress: { total: 2, completed: 1, successful: 1, failed: 0 },
    sources: [
      complete.sources[0],
      {
        storeId: "liberty",
        status: "pending",
        matchedOffers: 0,
        availableOffers: 0,
        cached: false,
      },
    ],
  };
  await page.route("**/api/v1/searches/*/events*", (route) =>
    route.fulfill({
      contentType: "text/event-stream",
      body: `event: ${posts > 1 ? "complete" : "snapshot"}\ndata: ${JSON.stringify(posts > 1 ? complete : partial)}\n\n`,
    }),
  );
  await page.route(/\/api\/v1\/searches\/[^/?]+(?:\?.*)?$/, (route) => {
    polls++;
    return route.fulfill({ json: complete });
  });
  await page.goto("/search?q=Atomic+Habits");
  await expect(page.locator(".offer-card")).toHaveCount(1);
  await expect(
    page.getByRole("button", { name: "Cancel search", exact: true }),
  ).toBeVisible();
  await noOverflow(page);
  await page.clock.install();
  await page
    .getByRole("button", { name: "Cancel search", exact: true })
    .click();
  await expect(page.getByText("Search updates stopped.")).toBeVisible();
  await page.clock.fastForward(10000);
  expect(polls).toBe(0);
  await expect(page.locator(".offer-card")).toHaveCount(1);
  await expect(page.getByRole("alert")).toHaveCount(0);
  await page.clock.resume();
  await page.screenshot({
    path: `test-results/cancelled-${testInfo.project.name}.png`,
    fullPage: true,
  });
  await page.getByRole("button", { name: "Start search", exact: true }).click();
  await expect(page.locator(".offer-card")).toHaveCount(2);
  expect(posts).toBe(2);
  await expect(page.getByText("Search updates stopped.")).toHaveCount(0);
});

test("cancel aborts a pending start request and ignores its late response", async ({
  page,
}) => {
  await setup(page);
  let release!: () => void, handled!: () => void;
  const pending = new Promise<void>((resolve) => {
    release = resolve;
  });
  const finished = new Promise<void>((resolve) => {
    handled = resolve;
  });
  let posts = 0,
    streams = 0;
  await page.route("**/api/v1/searches", async (route) => {
    posts++;
    if (posts === 1) await pending;
    try {
      await route.fulfill({ status: 202, json: complete });
    } catch {
      /* The intentionally aborted request may no longer accept a response. */
    }
    if (posts === 1) handled();
  });
  await page.route("**/api/v1/searches/*/events*", (route) => {
    streams++;
    return route.abort();
  });
  const sent = page.waitForRequest(
    (request) =>
      request.method() === "POST" && request.url().endsWith("/api/v1/searches"),
  );
  await page.goto("/search?q=Atomic+Habits");
  await sent;
  await page
    .getByRole("button", { name: "Cancel search", exact: true })
    .click();
  release();
  await finished;
  await expect(page.getByText("Search updates stopped.")).toBeVisible();
  await expect(page.locator(".offer-card")).toHaveCount(0);
  expect(streams).toBe(0);
  await page.getByRole("button", { name: "Start search", exact: true }).click();
  await expect(page.locator(".offer-card")).toHaveCount(2);
  expect(posts).toBe(2);
});
