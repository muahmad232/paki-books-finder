import { expect, test, type Page } from "@playwright/test";

async function catalog(page: Page) {
  await page.route("**/api/v1/stores", (route) =>
    route.fulfill({ json: { stores: [], defaultStoreIds: [] } }),
  );
}

test("editorial landing has readable text, working local photos and a narrow-screen layout", async ({
  page,
}, info) => {
  await catalog(page);
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/");
  await page.evaluate(() => document.fonts.ready);
  const images = page.locator(".landing-hero-photo img, .stack-photo img");
  await page.locator(".stack-photo").scrollIntoViewIfNeeded();
  await expect
    .poll(() =>
      images.evaluateAll((items) =>
        items.every(
          (item) =>
            (item as HTMLImageElement).complete &&
            (item as HTMLImageElement).naturalWidth > 0,
        ),
      ),
    )
    .toBe(true);
  for (const image of await images.all())
    await expect(image).toHaveAttribute("src", /^\/images\//);
  const readability = await page
    .locator(".landing-description")
    .evaluate((element) => {
      const style = getComputedStyle(element),
        background = getComputedStyle(document.body).backgroundColor;
      function luminance(color: string) {
        const channels = color
          .match(/[\d.]+/g)!
          .slice(0, 3)
          .map(Number)
          .map((value) => {
            const n = value / 255;
            return n <= 0.04045 ? n / 12.92 : ((n + 0.055) / 1.055) ** 2.4;
          });
        return (
          channels[0] * 0.2126 + channels[1] * 0.7152 + channels[2] * 0.0722
        );
      }
      const text = luminance(style.color),
        paper = luminance(background);
      return {
        fontSize: parseFloat(style.fontSize),
        contrast:
          (Math.max(text, paper) + 0.05) / (Math.min(text, paper) + 0.05),
      };
    });
  expect(readability.fontSize).toBeGreaterThanOrEqual(16);
  expect(readability.contrast).toBeGreaterThanOrEqual(4.5);
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.screenshot({
    path: `test-results/editorial-${info.project.name}.png`,
    fullPage: true,
    scale: "css",
  });
  await page.locator("footer").scrollIntoViewIfNeeded();
  await page.screenshot({
    path: `test-results/editorial-footer-${info.project.name}.png`,
    scale: "css",
  });
  await page
    .getByRole("link", { name: "A little inspiration", exact: true })
    .click();
  await expect(page).toHaveURL(/#discover$/);
  await expect(
    page.getByRole("heading", { name: "Where will your next read take you?" }),
  ).toBeInViewport();
  if (info.project.name === "mobile") {
    await page.setViewportSize({ width: 320, height: 740 });
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    ).toBe(true);
  }
});

test("route transitions preserve navigation and put keyboard focus on the new page", async ({
  page,
}) => {
  await catalog(page);
  await page.goto("/");
  await page
    .getByRole("link", { name: "Find your next book", exact: true })
    .click();
  await expect(page).toHaveURL(/\/find$/);
  await expect(page.locator("#main")).toBeFocused();
  await expect(page.getByRole("searchbox")).toBeVisible();
  await page.getByRole("searchbox").fill("An unfinished search");
  await page.getByRole("button", { name: "Choose bookstores" }).click();
  await expect(page.getByRole("searchbox")).toHaveValue("An unfinished search");
  await page.goBack();
  await expect(
    page.getByRole("heading", { name: /A whole country/ }),
  ).toBeVisible();
});

test("reduced motion and browsers without View Transitions keep links and content working", async ({
  page,
}) => {
  await catalog(page);
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.addInitScript(() =>
    Object.defineProperty(document, "startViewTransition", {
      value: undefined,
      configurable: true,
    }),
  );
  await page.goto("/");
  await page
    .getByRole("link", { name: "Find your next book", exact: true })
    .click();
  await expect(page).toHaveURL(/\/find$/);
  await expect(page.locator("#main")).toBeFocused();
  expect(
    await page
      .locator("#main")
      .evaluate((element) =>
        element
          .getAnimations({ subtree: true })
          .some((animation) => animation.playState === "running"),
      ),
  ).toBe(false);
  await expect(page.getByRole("searchbox")).toBeVisible();
});
