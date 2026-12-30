import { expect, test, type Page } from "@playwright/test";

const catalog = {
  defaultStoreIds: ["complete", "uncertain", "partial"],
  stores: [
    { id: "complete", name: "Complete Books" },
    { id: "uncertain", name: "Uncertain Books" },
    { id: "partial", name: "Partial Books" },
  ].map((store) => ({
    ...store,
    origin: `https://${store.id}.example`,
    enabled: true,
    defaultSelected: true,
    verification: "partial",
    note: "",
  })),
};
const id = "00000000-0000-4000-8000-000000000001";
function batch(queries: string[], running = false, failed = false) {
  return {
    id,
    state: running ? "running" : "completed",
    createdAt: new Date().toISOString(),
    expiresAt: new Date(Date.now() + 7200000).toISOString(),
    books: queries.map((query, index) => {
      const stores = index === 0 ? catalog.stores : catalog.stores.slice(0, 2);
      const error = failed && index === 1;
      return {
        query,
        status: running ? "running" : "completed",
        snapshot: {
          id,
          query,
          state: running ? "running" : "completed",
          progress: {
            total: 3,
            completed: running ? 0 : 3,
            successful: error ? 0 : 3,
            failed: error ? 3 : 0,
          },
          sources: catalog.stores.map((store) => ({
            storeId: store.id,
            status: error
              ? "error"
              : stores.includes(store)
                ? "matched"
                : "no_match",
            matchedOffers: 1,
            availableOffers: 1,
            cached: false,
          })),
          offers:
            error || (running && index > 0)
              ? []
              : stores.map((store) => ({
                  id: `${store.id}-${index}`,
                  storeId: store.id,
                  storeName: store.name,
                  title: query,
                  author: "An author",
                  url: `${store.origin}/books/${encodeURIComponent(query)}`,
                  imageUrl: null,
                  price: "1200.00",
                  currency: "PKR",
                  isbn: null,
                  binding: "Paperback",
                  language: "English",
                  publisher: null,
                  availability:
                    store.id === "uncertain" ? "unknown" : "in_stock",
                  checkedAt: new Date().toISOString(),
                  matchScore: 1,
                })),
        },
      };
    }),
  };
}
async function setup(page: Page) {
  await page.route("**/api/v1/stores", (route) =>
    route.fulfill({ json: catalog }),
  );
}
async function fillList(page: Page) {
  await page.getByLabel("Book 1", { exact: true }).fill("Atomic Habits");
  await page.getByLabel("Book 2", { exact: true }).fill("The Alchemist");
}

test("one batch groups whole lists by bookstore and preserves stock and partial matches", async ({
  page,
}, info) => {
  await setup(page);
  const requests: { queries: string[]; storeIds?: string[] }[] = [];
  let singleRequests = 0;
  await page.route("**/api/v1/searches", (route) => {
    singleRequests++;
    return route.abort();
  });
  await page.route("**/api/v1/batches", (route) => {
    const body = route.request().postDataJSON();
    requests.push(body);
    return route.fulfill({ status: 202, json: batch(body.queries) });
  });
  await page.goto("/find");
  const menu = page.getByRole("button", { name: "Open navigation" });
  if (await menu.isVisible()) await menu.click();
  await page
    .getByRole("navigation")
    .getByRole("link", { name: "Find multiple books" })
    .click();
  await expect(page).toHaveURL(/\/multi-book$/);
  await fillList(page);
  await page
    .getByRole("button", { name: "Find bookstores for all books" })
    .click();
  const results = page.getByRole("region", {
    name: "Multi-book search results",
  });
  await expect(results.getByRole("status")).toContainText(
    "Search finished. 2 bookstores list every requested book.",
  );
  const complete = results.getByRole("article", {
    name: "Complete Books: 2 of 2 books",
  });
  await expect(
    complete.getByText("All books in stock", { exact: true }),
  ).toBeVisible();
  await expect(
    complete.getByRole("link", {
      name: "View Atomic Habits at Complete Books",
    }),
  ).toHaveAttribute("href", "https://complete.example/books/Atomic%20Habits");
  const uncertain = results.getByRole("article", {
    name: "Uncertain Books: 2 of 2 books",
  });
  await expect(
    uncertain.getByText("All books listed · check stock"),
  ).toBeVisible();
  await expect(uncertain.getByText(/Stock unconfirmed/)).toHaveCount(2);
  await results
    .getByText("Partial matches — 1 bookstore", { exact: true })
    .click();
  await expect(
    results
      .getByRole("article", { name: "Partial Books: 1 of 2 books" })
      .getByText("No distinct listing found"),
  ).toBeVisible();
  expect(requests).toHaveLength(1);
  expect(requests[0].queries).toEqual(["Atomic Habits", "The Alchemist"]);
  expect(singleRequests).toBe(0);
  await page.getByLabel("Book 1", { exact: true }).fill("A new book");
  await expect(
    complete.getByText("Atomic Habits", { exact: true }).first(),
  ).toBeVisible();
  expect(requests).toHaveLength(1);
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBe(true);
  await page.screenshot({
    path: `test-results/multi-book-${info.project.name}.png`,
    fullPage: true,
  });
});

test("list validates duplicates, supports add/remove, and submits selected sources once", async ({
  page,
}) => {
  await setup(page);
  const bodies: { queries: string[]; storeIds: string[] }[] = [];
  await page.route("**/api/v1/batches", (route) => {
    const body = route.request().postDataJSON();
    bodies.push(body);
    return route.fulfill({ status: 202, json: batch(body.queries) });
  });
  await page.goto("/multi-book");
  await page
    .getByRole("button", { name: "Find bookstores for all books" })
    .click();
  await expect(page.getByRole("alert")).toContainText("every book");
  await fillList(page);
  await page.getByLabel("Book 2", { exact: true }).fill(" atomic   habits ");
  await page
    .getByRole("button", { name: "Find bookstores for all books" })
    .click();
  await expect(page.getByRole("alert")).toContainText("different");
  expect(bodies).toHaveLength(0);
  await page.getByLabel("Book 2", { exact: true }).fill("The Alchemist");
  await page.getByRole("button", { name: "Add another book" }).click();
  await expect(page.getByLabel("Book 3", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Remove book 3" }).click();
  await page.getByRole("button", { name: "Choose bookstores" }).click();
  await page.getByLabel("Uncertain Books").uncheck();
  await page.getByLabel("Partial Books").uncheck();
  await page
    .getByRole("button", { name: "Use 1 bookstore", exact: true })
    .click();
  await page
    .getByRole("button", { name: "Find bookstores for all books" })
    .click();
  await expect.poll(() => bodies.length).toBe(1);
  expect(bodies[0].storeIds).toEqual(["complete"]);
});

test("all titles start together with one results stream; cancel preserves results and allows restart", async ({
  page,
}) => {
  await setup(page);
  let completed = false,
    streams = 0;
  const requests: string[][] = [];
  await page.route("**/api/v1/batches", (route) => {
    const { queries } = route.request().postDataJSON();
    requests.push(queries);
    return route.fulfill({ status: 202, json: batch(queries, !completed) });
  });
  await page.route("**/api/v1/batches/*/events", () => {
    streams++;
  });
  await page.goto("/multi-book");
  await fillList(page);
  await page.getByRole("button", { name: "Add another book" }).click();
  await page.getByLabel("Book 3", { exact: true }).fill("Raja Gidh");
  await page
    .getByRole("button", { name: "Find bookstores for all books" })
    .click();
  await expect.poll(() => streams).toBe(1);
  expect(requests).toHaveLength(1);
  expect(requests[0]).toHaveLength(3);
  await page.getByText("Progress for each book").click();
  await expect(page.getByText(/— Checking bookstores/)).toHaveCount(3);
  await page.getByRole("button", { name: "Cancel multi-book search" }).click();
  await expect(page.getByRole("status")).toContainText("Search stopped");
  await page.getByText("Partial matches — 3 bookstores").click();
  await expect(
    page.getByRole("link", { name: "View Atomic Habits at Complete Books" }),
  ).toBeVisible();
  completed = true;
  await page.getByRole("button", { name: "Search this list again" }).click();
  await expect(page.getByRole("status")).toContainText("Search finished");
  expect(requests).toHaveLength(2);
  expect(streams).toBe(1);
});

test("polling recovers if the combined stream fails", async ({ page }) => {
  await setup(page);
  let gets = 0;
  const queries = ["Atomic Habits", "The Alchemist"];
  await page.route("**/api/v1/batches", (route) =>
    route.fulfill({ status: 202, json: batch(queries, true) }),
  );
  await page.route("**/api/v1/batches/*/events", (route) => route.abort());
  await page.route(/\/api\/v1\/batches\/[^/]+$/, (route) => {
    gets++;
    return route.fulfill({ json: batch(queries) });
  });
  await page.goto("/multi-book");
  await fillList(page);
  await page
    .getByRole("button", { name: "Find bookstores for all books" })
    .click();
  await expect(page.getByRole("status")).toContainText("Search finished", {
    timeout: 15000,
  });
  expect(gets).toBe(1);
});

test("one combined SSE response completes all books without individual requests", async ({
  page,
}) => {
  await setup(page);
  const queries = ["Atomic Habits", "The Alchemist", "Raja Gidh"];
  let posts = 0,
    streams = 0;
  await page.route("**/api/v1/batches", (route) => {
    posts++;
    return route.fulfill({ status: 202, json: batch(queries, true) });
  });
  await page.route("**/api/v1/batches/*/events", (route) => {
    streams++;
    return route.fulfill({
      contentType: "text/event-stream",
      body: `event: complete\ndata: ${JSON.stringify(batch(queries))}\n\n`,
    });
  });
  await page.goto("/multi-book");
  await fillList(page);
  await page.getByRole("button", { name: "Add another book" }).click();
  await page.getByLabel("Book 3", { exact: true }).fill("Raja Gidh");
  await page
    .getByRole("button", { name: "Find bookstores for all books" })
    .click();
  await expect(page.getByRole("status")).toContainText("Search finished");
  expect(posts).toBe(1);
  expect(streams).toBe(1);
  await expect(
    page.getByRole("article", { name: "Complete Books: 3 of 3 books" }),
  ).toBeVisible();
});

test("a failed source never becomes a full bundle or a false no-stock claim", async ({
  page,
}) => {
  await setup(page);
  await page.route("**/api/v1/batches", (route) =>
    route.fulfill({
      status: 202,
      json: batch(["Atomic Habits", "The Alchemist"], false, true),
    }),
  );
  await page.goto("/multi-book");
  await fillList(page);
  await page
    .getByRole("button", { name: "Find bookstores for all books" })
    .click();
  const results = page.getByRole("region", {
    name: "Multi-book search results",
  });
  await expect(results.getByRole("status")).toContainText(
    "0 bookstores list every requested book",
  );
  await expect(results.getByRole("alert")).toContainText(
    "Missing results do not mean those books are unavailable",
  );
  await expect(
    results.getByText("All books in stock", { exact: true }),
  ).toHaveCount(0);
  await results.getByText("Partial matches — 3 bookstores").click();
  await expect(
    results.getByText("Could not check", { exact: true }),
  ).toHaveCount(3);
});

test("a late batch response after cancellation is ignored", async ({
  page,
}) => {
  await setup(page);
  let release!: () => void,
    posted = false;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route("**/api/v1/batches", async (route) => {
    posted = true;
    await gate;
    await route
      .fulfill({ status: 202, json: batch(["Atomic Habits", "The Alchemist"]) })
      .catch(() => {});
  });
  await page.goto("/multi-book");
  await fillList(page);
  await page
    .getByRole("button", { name: "Find bookstores for all books" })
    .click();
  await expect.poll(() => posted).toBe(true);
  await page.getByRole("button", { name: "Cancel multi-book search" }).click();
  release();
  await expect(page.getByRole("status")).toContainText("Search stopped");
  await expect(
    page.getByText("All books in stock", { exact: true }),
  ).toHaveCount(0);
});
