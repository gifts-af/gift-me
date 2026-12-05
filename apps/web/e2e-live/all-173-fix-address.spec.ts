import { expect, test } from "@playwright/test";

// ALL-173: the fix page for an address the store rejected is deployed and never shows a form
// when there's nothing to fix. Read-only: it never submits, so nothing is bought. A real
// rejection can't be made on production without buying; that path is tested locally. Run with
// `pnpm live-check e2e-live/all-173-fix-address.spec.ts`.

test("a round that isn't there is not found, not an error", async ({ page }) => {
  // The page streams, so a missing round answers 200 with Next's not-found page, as the round page does.
  const res = await page.goto("/rounds/00000000-0000-4000-8000-000000000173/address");
  expect(res?.status()).toBeLessThan(500);
  await expect(page.getByText("This page could not be found.")).toBeVisible();
});

test("one of the account's rounds with nothing to fix says so and goes back to the gift", async ({ page }) => {
  await page.goto("/gifts");
  const link = page.locator('a[href^="/rounds/"]').first();
  test.skip((await link.count()) === 0, "The QA account has no rounds to open.");
  const href = (await link.getAttribute("href"))!.split("?")[0];
  const res = await page.goto(`${href}/address`);
  expect(res?.status()).toBe(200);
  await expect(page.getByRole("heading", { name: "Fix the address" })).toBeVisible();
  await expect(page.getByRole("status")).toBeVisible();
  await expect(page.getByRole("button", { name: "Order with this address" })).toHaveCount(0);
  await page.getByRole("link", { name: /^Back to / }).click();
  await expect(page).toHaveURL(new RegExp(`${href}$`));
});
