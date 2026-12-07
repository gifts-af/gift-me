import { expect, test } from "@playwright/test";
import { phoneLayoutProblems } from "../e2e/phone-layout";

// ALL-220 on giftsaf.com, as the QA account: the iPhone Shortcut is live
// (app_settings iphone_shortcut_url set 2026-12-06), so My list shows the shortcut tip
// ("Found something in Amazon or Safari?", Set it up · 1 minute) to an iPhone, its Set it up linking to the how-to page
// (/iphone-shortcut), whose Get the shortcut opens the Shortcut's iCloud page
// (e2e-live/all-223-iphone-shortcut-page.spec.ts). Android and computers don't see it. Once used (My list opened through
// ?add=) or dismissed with Not now it goes for good (ALL-223); that's checked as a
// guest in a fresh browser, so nothing is left on the QA account, which must
// keep seeing the link. Run with
// `pnpm live-check e2e-live/all-220-iphone-shortcut.spec.ts`.
const SHORTCUT_URL = "https://www.icloud.com/shortcuts/787053dc599b4059b1ef2de633a9ae83";
const IPHONE_UA =
  "Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1";

async function openMyList(page: import("@playwright/test").Page, query = "") {
  await page.goto(`/lists${query}`);
  await expect(page.getByLabel("Paste a link")).toBeEnabled({ timeout: 20_000 });
}

test.describe("on an iPhone", () => {
  test.use({ userAgent: IPHONE_UA });

  test("My list shows the iPhone shortcut tip, its button on one line", { tag: "@layout" }, async ({ page }, info) => {
    test.skip(info.project.name !== "android", "One phone-sized run is enough.");
    await openMyList(page);
    expect(await page.evaluate(() => navigator.userAgent)).toContain("iPhone");
    const link = page.getByRole("link", { name: "Set it up · 1 minute" });
    await expect(link).toBeVisible();
    await expect(link).toHaveAttribute("href", "/iphone-shortcut");
    await expect(page.getByRole("heading", { name: "Found something in Amazon or Safari?" })).toBeVisible();
    // On one line: a wrap would give the text more than one box.
    const lines = await link.evaluate((a) => {
      const range = document.createRange();
      range.selectNodeContents(a);
      return range.getClientRects().length;
    });
    expect(lines).toBe(1);
    expect(await phoneLayoutProblems(page)).toEqual([]);
    await page.screenshot({ path: info.outputPath("my-list-iphone-shortcut.png") });
    await link.click();
    await expect(page.getByRole("heading", { level: 1, name: "Save gifts from any app" })).toBeVisible({ timeout: 20_000 });
    await expect(page.getByRole("link", { name: "Get the shortcut" }).first()).toHaveAttribute("href", SHORTCUT_URL);
  });

  test.describe("as a guest, in a fresh browser", () => {
    test.use({ storageState: { cookies: [], origins: [] } });
    const LINK = { name: "Set it up · 1 minute" };

    test("tapping Not now hides it, and it stays hidden", async ({ page }, info) => {
      test.skip(info.project.name !== "android", "One phone-sized run is enough.");
      await openMyList(page);
      await expect(page.getByRole("link", LINK)).toBeVisible();
      await page
        .getByRole("region", { name: "Found something in Amazon or Safari?" })
        .getByRole("button", { name: "Not now" })
        .click();
      await expect(page.getByRole("link", LINK)).toHaveCount(0);
      await openMyList(page);
      await expect(page.getByRole("heading", { name: "Found something in Amazon or Safari?" })).toHaveCount(0);
      await page.screenshot({ path: info.outputPath("my-list-iphone-guest-dismissed.png") });
    });

    test("arriving through the Shortcut hides it, and it stays hidden", async ({ page }, info) => {
      test.skip(info.project.name !== "android", "One phone-sized run is enough.");
      await openMyList(page, "?add=Mug");
      await expect(page.getByRole("link", LINK)).toHaveCount(0);
      await openMyList(page);
      await expect(page.getByRole("link", LINK)).toHaveCount(0);
    });
  });
});

test("My list has no iPhone Shortcut link on Android or a computer", async ({ page }, info) => {
  await openMyList(page);
  expect(await page.evaluate(() => navigator.userAgent)).not.toMatch(/iPhone|iPad/);
  await expect(page.getByRole("link", { name: "Set it up · 1 minute" })).toHaveCount(0);
  await expect(page.getByRole("heading", { name: "Found something in Amazon or Safari?" })).toHaveCount(0);
  await page.screenshot({ path: info.outputPath(`my-list-no-shortcut-${info.project.name}.png`) });
});
