import { expect, test, type Page } from "@playwright/test";
import { createFreshUser } from "./fresh-user";
import { phoneLayoutProblems } from "./phone-layout";
import { signIn } from "./sign-in";

// The how-to page My list's "Install the iPhone shortcut" link opens: three
// pictured steps and Get the shortcut, which opens the iCloud link from
// app_settings iphone_shortcut_url (set for the run in global-setup.ts). Not
// found while the setting is empty is in the page's component tests.
test.skip(!!process.env.E2E_BASE_URL, "needs the run's local setting");

const ICLOUD = "https://www.icloud.com/shortcuts/e2e-save-to-giftsaf";

async function openHowTo(page: Page) {
  const response = await page.goto("/iphone-shortcut");
  expect(response?.status()).toBe(200);
  await expect(page.getByRole("heading", { level: 1, name: "Save gifts from any app" })).toBeVisible();
}

test("a guest sees the steps, Get the shortcut and a way to sign in, fitting the screen", { tag: "@layout" }, async ({ page }) => {
  await openHowTo(page);
  const gets = page.getByRole("link", { name: "Get the shortcut" });
  await expect(gets).toHaveCount(2);
  for (const get of await gets.all()) await expect(get).toHaveAttribute("href", ICLOUD);
  await expect(page.getByRole("heading", { level: 2 })).toHaveText([
    "Add it to your iPhone",
    "Share a product to GiftsAF",
    "Stay signed in to GiftsAF in Safari",
  ]);
  await expect(page.getByRole("img", { name: /^Drawing:/ })).toHaveCount(3);
  const main = page.getByRole("main");
  await expect(main.getByRole("link", { name: "Sign in" })).toHaveAttribute("href", "/auth/login?next=%2Fiphone-shortcut");
  await expect(main.getByRole("link", { name: "Create a list" })).toHaveAttribute("href", "/auth/sign-up?next=%2Fiphone-shortcut");
  expect(await phoneLayoutProblems(page)).toEqual([]);
  await page.screenshot({ path: test.info().outputPath(`how-to-guest-${test.info().project.name}.png`), fullPage: true });
});

test("a guest can go back to My list", async ({ page }) => {
  await openHowTo(page);
  await page.getByRole("link", { name: "← Back to My list" }).click();
  await expect(page).toHaveURL(/\/lists$/);
});

test("signed in, step 3 says you're set and the page leads back to My list", { tag: "@layout" }, async ({ page }) => {
  await signIn(page, await createFreshUser());
  await openHowTo(page);
  await expect(page.getByText("You’re signed in here, so you’re set.")).toBeVisible();
  await expect(page.getByRole("main").getByRole("link", { name: "Sign in" })).toHaveCount(0);
  expect(await phoneLayoutProblems(page)).toEqual([]);
  await page.screenshot({ path: test.info().outputPath(`how-to-signed-in-${test.info().project.name}.png`), fullPage: true });
  await page.getByRole("link", { name: "← Back to My list" }).click();
  await expect(page).toHaveURL(/\/lists$/);
});

test("fits a 320 px phone, in dark too", { tag: "@layout" }, async ({ page }) => {
  test.skip(test.info().project.name === "desktop", "a phone width");
  await page.setViewportSize({ width: 320, height: 640 });
  await page.emulateMedia({ colorScheme: "dark" });
  await openHowTo(page);
  expect(await phoneLayoutProblems(page)).toEqual([]);
  await page.screenshot({ path: test.info().outputPath(`how-to-320-dark-${test.info().project.name}.png`), fullPage: true });
});
