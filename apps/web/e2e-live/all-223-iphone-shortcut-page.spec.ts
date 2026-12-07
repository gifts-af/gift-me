import { expect, test, type Page } from "@playwright/test";
import { phoneLayoutProblems } from "../e2e/phone-layout";

// ALL-223 on giftsaf.com: the iPhone shortcut how-to page, which My list's
// "Install the iPhone shortcut" link opens. Its Get the shortcut buttons open the
// Shortcut's iCloud page; step 3 says you're set when signed in and offers sign-in
// when not. Read-only. Run with
// `pnpm live-check e2e-live/all-223-iphone-shortcut-page.spec.ts`.
const SHORTCUT_URL = "https://www.icloud.com/shortcuts/787053dc599b4059b1ef2de633a9ae83";
const IPHONE_UA =
  "Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1";

async function openHowTo(page: Page) {
  await page.goto("/iphone-shortcut");
  await expect(page.getByRole("heading", { level: 1, name: "Save gifts from any app" })).toBeVisible({ timeout: 20_000 });
  const gets = page.getByRole("link", { name: "Get the shortcut" });
  await expect(gets).toHaveCount(2);
  for (const get of await gets.all()) await expect(get).toHaveAttribute("href", SHORTCUT_URL);
  await expect(page.getByRole("img", { name: /^Drawing:/ })).toHaveCount(3);
}

test.describe("on an iPhone", () => {
  test.use({ userAgent: IPHONE_UA });

  test("signed in: the page shows the steps, Get the shortcut and you're set", { tag: "@layout" }, async ({ page }, info) => {
    test.skip(info.project.name !== "android", "One phone-sized run is enough.");
    await openHowTo(page);
    await expect(page.getByText("You’re signed in here, so you’re set.")).toBeVisible();
    expect(await phoneLayoutProblems(page)).toEqual([]);
    await page.screenshot({ path: info.outputPath("how-to-signed-in-light.png"), fullPage: true });
    await page.emulateMedia({ colorScheme: "dark" });
    await page.screenshot({ path: info.outputPath("how-to-signed-in-dark.png"), fullPage: true });
  });

  test.describe("signed out", () => {
    test.use({ storageState: { cookies: [], origins: [] } });

    test("the page offers Sign in and Create a list, and fits 320 px", { tag: "@layout" }, async ({ page }, info) => {
      test.skip(info.project.name !== "android", "One phone-sized run is enough.");
      await openHowTo(page);
      const main = page.getByRole("main");
      await expect(main.getByRole("link", { name: "Sign in" })).toBeVisible();
      await expect(main.getByRole("link", { name: "Create a list" })).toBeVisible();
      expect(await phoneLayoutProblems(page)).toEqual([]);
      await page.screenshot({ path: info.outputPath("how-to-signed-out-375.png"), fullPage: true });
      await page.setViewportSize({ width: 320, height: 640 });
      await page.emulateMedia({ colorScheme: "dark" });
      expect(await phoneLayoutProblems(page)).toEqual([]);
      await page.screenshot({ path: info.outputPath("how-to-signed-out-320-dark.png"), fullPage: true });
    });
  });
});
