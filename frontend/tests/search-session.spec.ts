import { expect, test, type Page } from "@playwright/test";

const id = "00000000-0000-4000-8000-000000000001";
const catalog = {
  defaultStoreIds: ["bookcorner", "liberty"],
  stores: [
    { id: "bookcorner", name: "Book Corner" },
    { id: "liberty", name: "Liberty Books" },
  ].map((store) => ({
    ...store,
    enabled: true,
    defaultSelected: true,
    verification: "partial",
    origin: `https://${store.id}.example`,
    note: "",
  })),
};
function snapshot(query = "Atomic Habits", state = "completed") {
  return {
    id,
    query,
    state,
    createdAt: new Date().toISOString(),
    expiresAt: new Date(Date.now() + 3600000).toISOString(),
    progress: {
      total: 1,
      completed: state === "completed" ? 1 : 0,
      successful: 1,
      failed: 0,
    },
    sources: [
      {
        storeId: "bookcorner",
        status: "matched",
        matchedOffers: 1,
        availableOffers: 1,
        cached: false,
      },
    ],
    offers: [
      {
        id: query,
        storeId: "bookcorner",
        storeName: "Book Corner",
        title: query,
        author: "An author",
        url: `https://bookcorner.example/books/${encodeURIComponent(query)}`,
        imageUrl: null,
        price: "1200.00",
        currency: "PKR",
        isbn: null,
        binding: "Paperback",
        language: "English",
        publisher: null,
        availability: "in_stock",
        checkedAt: new Date().toISOString(),
        matchScore: 1,
      },
    ],
    coverage: "Bounded search",
  };
}
async function setup(page: Page) {
  await page.route("**/api/v1/stores", (route) =>
    route.fulfill({ json: catalog }),
  );
  await page.emulateMedia({ reducedMotion: "reduce" });
}
async function nav(page: Page, name: string) {
  const open = page.getByRole("button", { name: "Open navigation" });
  const mobile = await page.locator(".menu-toggle").isVisible();
  if (await open.isVisible()) await open.click();
  await page
    .getByRole("navigation")
    .getByRole("link", { name, exact: true })
    .click();
  if (mobile) await expect(open).toBeVisible();
}

test("an accepted running batch is fetched by its existing ID after navigation", async ({
  page,
}) => {
  await setup(page);
  let posts = 0,
    gets = 0,
    streams = 0;
  const queries = ["Atomic Habits", "The Alchemist"];
  const batch = (state: string) => ({
    id,
    state,
    createdAt: new Date().toISOString(),
    expiresAt: new Date(Date.now() + 7200000).toISOString(),
    books: queries.map((query) => ({
      query,
      status: state === "completed" ? "completed" : "running",
      snapshot: snapshot(query, state),
    })),
  });
  await page.route("**/api/v1/batches", (route) => {
    posts++;
    return route.fulfill({ status: 202, json: batch("running") });
  });
  await page.route("**/api/v1/batches/*/events", (route) => {
    streams++;
    return route.fulfill({
      contentType: "text/event-stream",
      body: `event: snapshot\ndata: ${JSON.stringify(batch("running"))}\n\n`,
    });
  });
  await page.route(/\/api\/v1\/batches\/[^/]+$/, (route) => {
    gets++;
    return route.fulfill({ json: batch("completed") });
  });
  await page.goto("/multi-book");
  for (const [index, query] of queries.entries())
    await page.getByLabel(`Book ${index + 1}`, { exact: true }).fill(query);
  await page
    .getByRole("button", { name: "Find bookstores for all books" })
    .click();
  await expect.poll(() => streams).toBe(1);
  await nav(page, "Bookstores");
  await nav(page, "Find multiple books");
  await expect(
    page
      .getByRole("region", { name: "Multi-book search results" })
      .getByRole("status"),
  ).toContainText("Search finished");
  expect(posts).toBe(1);
  expect(gets).toBe(1);
  await expect(
    page.getByRole("article", { name: "Book Corner: 2 of 2 books" }),
  ).toBeVisible();
});

test("completed search and filters survive page navigation without a second search", async ({
  page,
}, info) => {
  await setup(page);
  let posts = 0;
  await page.route("**/api/v1/searches", (route) => {
    posts++;
    return route.fulfill({ status: 202, json: snapshot() });
  });
  await page.goto("/search?q=Atomic+Habits&sort=price_desc&format=paperback");
  await expect(page.locator(".offer-card")).toHaveCount(1);
  await expect(page.locator("#sort")).toHaveValue("price_desc");
  expect(
    await page
      .locator("#sort")
      .evaluate((element) => parseFloat(getComputedStyle(element).paddingLeft)),
  ).toBeGreaterThanOrEqual(12);
  await nav(page, "Bookstores");
  await expect(
    page.getByRole("heading", { name: "A country full of stories." }),
  ).toBeVisible();
  await nav(page, "Find a book");
  await expect(page).toHaveURL(
    /q=Atomic\+Habits&sort=price_desc&format=paperback/,
  );
  await expect(page.locator(".offer-card")).toHaveCount(1);
  await expect(page.locator("#sort")).toHaveValue("price_desc");
  await expect(page.getByLabel("Filter by binding")).toHaveValue("paperback");
  expect(posts).toBe(1);
  await page.locator(".sort-select").screenshot({
    path: `test-results/sort-padding-${info.project.name}.png`,
    scale: "css",
  });
  await nav(page, "Home");
  await page
    .getByRole("link", { name: "Find your next book", exact: true })
    .click();
  await expect(page.locator(".offer-card")).toHaveCount(1);
  expect(posts).toBe(1);
  await page.getByRole("button", { name: "Search books", exact: true }).click();
  await expect.poll(() => posts).toBe(2);
});

test("running search resumes the existing results stream after returning, not another POST", async ({
  page,
}) => {
  await setup(page);
  let posts = 0,
    streams = 0;
  await page.route("**/api/v1/searches", (route) => {
    posts++;
    return route.fulfill({
      status: 202,
      json: snapshot("Atomic Habits", "running"),
    });
  });
  await page.route("**/api/v1/searches/*/events*", (route) => {
    streams++;
    const value = snapshot(
      "Atomic Habits",
      streams === 1 ? "running" : "completed",
    );
    return route.fulfill({
      contentType: "text/event-stream",
      body: `event: ${value.state === "completed" ? "complete" : "snapshot"}\ndata: ${JSON.stringify(value)}\n\n`,
    });
  });
  await page.goto("/search?q=Atomic+Habits");
  await expect.poll(() => streams).toBe(1);
  await nav(page, "Bookstores");
  await nav(page, "Find a book");
  await expect(page.locator(".offer-card")).toHaveCount(1);
  await expect.poll(() => streams).toBe(2);
  expect(posts).toBe(1);
  await expect(
    page.getByRole("button", { name: "Cancel search", exact: true }),
  ).toHaveCount(0);
});

test("cancelled searches retain their listings and stay stopped after navigation", async ({
  page,
}) => {
  await setup(page);
  let posts = 0,
    streams = 0;
  await page.route("**/api/v1/searches", (route) => {
    posts++;
    return route.fulfill({
      status: 202,
      json: snapshot("Atomic Habits", "running"),
    });
  });
  await page.route("**/api/v1/searches/*/events*", (route) => {
    streams++;
    return route.fulfill({
      contentType: "text/event-stream",
      body: `event: snapshot\ndata: ${JSON.stringify(snapshot("Atomic Habits", "running"))}\n\n`,
    });
  });
  await page.goto("/search?q=Atomic+Habits");
  await expect.poll(() => streams).toBe(1);
  await page
    .getByRole("button", { name: "Cancel search", exact: true })
    .click();
  await nav(page, "Bookstores");
  await nav(page, "Find a book");
  await expect(page.locator(".offer-card")).toHaveCount(1);
  await expect(
    page.getByRole("button", { name: "Start search", exact: true }),
  ).toBeVisible();
  expect(posts).toBe(1);
  expect(streams).toBe(1);
});

test("multi-book results, draft titles and selected stores survive navigation independently of single-book results", async ({
  page,
}) => {
  await setup(page);
  let batches = 0,
    searches = 0;
  await page.route("**/api/v1/searches", (route) => {
    searches++;
    return route.fulfill({ status: 202, json: snapshot() });
  });
  await page.route("**/api/v1/batches", (route) => {
    batches++;
    const { queries } = route.request().postDataJSON();
    return route.fulfill({
      status: 202,
      json: {
        id,
        state: "completed",
        createdAt: new Date().toISOString(),
        expiresAt: new Date(Date.now() + 7200000).toISOString(),
        books: queries.map((query: string) => ({
          query,
          status: "completed",
          snapshot: snapshot(query),
        })),
      },
    });
  });
  await page.goto("/search?q=Atomic+Habits");
  await expect(page.locator(".offer-card")).toHaveCount(1);
  await nav(page, "Find multiple books");
  await page.getByLabel("Book 1", { exact: true }).fill("Atomic Habits");
  await page.getByLabel("Book 2", { exact: true }).fill("The Alchemist");
  await page.getByRole("button", { name: "Choose bookstores" }).click();
  await page.getByLabel("Liberty Books").uncheck();
  await page
    .getByRole("button", { name: "Use 1 bookstore", exact: true })
    .click();
  await page
    .getByRole("button", { name: "Find bookstores for all books" })
    .click();
  await expect(
    page.getByRole("article", { name: "Book Corner: 2 of 2 books" }),
  ).toBeVisible();
  await page.getByLabel("Book 1", { exact: true }).fill("A draft for later");
  await nav(page, "Find a book");
  await expect(page.locator(".offer-card")).toHaveCount(1);
  expect(searches).toBe(1);
  await nav(page, "Find multiple books");
  await expect(page.getByLabel("Book 1", { exact: true })).toHaveValue(
    "A draft for later",
  );
  await expect(page.getByLabel("Book 2", { exact: true })).toHaveValue(
    "The Alchemist",
  );
  await expect(
    page.getByRole("article", { name: "Book Corner: 2 of 2 books" }),
  ).toBeVisible();
  expect(batches).toBe(1);
  await page.getByRole("button", { name: "Choose bookstores" }).click();
  await expect(
    page.getByRole("checkbox", { name: /Book Corner/ }),
  ).toBeChecked();
  await expect(
    page.getByRole("checkbox", { name: /Liberty Books/ }),
  ).not.toBeChecked();
  await page.getByRole("button", { name: "Close bookstore selection" }).click();
  await page.getByRole("button", { name: "Search this list again" }).click();
  await expect.poll(() => batches).toBe(2);
});
