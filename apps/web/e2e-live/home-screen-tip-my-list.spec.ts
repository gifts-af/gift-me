import { expect, test, type Page } from "@playwright/test";
import { phoneLayoutProblems } from "../e2e/phone-layout";

// The Home Screen tip on My list, one tip per phone, on giftsaf.com as the QA
// account. Android gets it leading with sharing ("Add gifts from any app"); an
// iPhone gets the shortcut tip instead, and the Home Screen tip only once that one is gone (checked as a
// guest in a fresh browser, so the QA account keeps its shortcut tip); a computer
// gets neither. Run with `pnpm live-check e2e-live/home-screen-tip-my-list.spec.ts`.
const IPHONE_UA =
  "Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1";
const HOME_TIP = { name: "Add GiftsAF to your Home Screen" };
const ANDROID_TIP = { name: "Add gifts from any app" };
const SHORTCUT = { name: "Set it up · 1 minute" };

async function openMyList(page: Page) {
  await page.goto("/lists");
  await expect(page.getByLabel("Paste a link")).toBeEnabled({ timeout: 20_000 });
}

test("Android shows the Home Screen tip worded for sharing; a computer shows none", { tag: "@layout" }, async ({ page }, info) => {
  await openMyList(page);
  await page.waitForLoadState("networkidle");
  if (info.project.name === "desktop") {
    await expect(page.getByRole("heading", ANDROID_TIP)).toHaveCount(0);
    await expect(page.getByRole("heading", HOME_TIP)).toHaveCount(0);
    return;
  }
  expect(await page.evaluate(() => navigator.userAgent)).toContain("Android");
  await expect(page.getByRole("heading", ANDROID_TIP)).toBeVisible();
  await expect(page.getByText(/shows up in your Share menu/)).toBeVisible();
  await expect(page.getByRole("link", SHORTCUT)).toHaveCount(0);
  const notNow = page.getByRole("button", { name: "Not now" });
  const lines = await notNow.evaluate((b) => {
    const range = document.createRange();
    range.selectNodeContents(b);
    return range.getClientRects().length;
  });
  expect(lines).toBe(1);
  expect(await phoneLayoutProblems(page)).toEqual([]);
  await page.screenshot({ path: info.outputPath("my-list-android-home-tip.png") });
});

test.describe("on an iPhone", () => {
  test.use({ userAgent: IPHONE_UA });

  test("the shortcut tip shows, not the Home Screen tip", { tag: "@layout" }, async ({ page }, info) => {
    test.skip(info.project.name !== "android", "One phone-sized run is enough.");
    await openMyList(page);
    await page.waitForLoadState("networkidle");
    await expect(page.getByRole("link", SHORTCUT)).toBeVisible();
    await expect(page.getByRole("heading", HOME_TIP)).toHaveCount(0);
    await page.screenshot({ path: info.outputPath("my-list-iphone-shortcut-only.png") });
  });

  test.describe("as a guest, in a fresh browser", () => {
    test.use({ storageState: { cookies: [], origins: [] } });

    test("once the shortcut tip is hidden, the Home Screen tip takes its place", async ({ page }, info) => {
      test.skip(info.project.name !== "android", "One phone-sized run is enough.");
      await openMyList(page);
      await expect(page.getByRole("link", SHORTCUT)).toBeVisible();
      await expect(page.getByRole("heading", HOME_TIP)).toHaveCount(0);
      await page
        .getByRole("region", { name: "Found something in Amazon or Safari?" })
        .getByRole("button", { name: "Not now" })
        .click();
      await expect(page.getByRole("heading", HOME_TIP)).toBeVisible();
      await expect(page.getByText("Add to Home Screen", { exact: true })).toBeVisible();
      await page.screenshot({ path: info.outputPath("my-list-iphone-home-tip.png") });
    });
  });
});
