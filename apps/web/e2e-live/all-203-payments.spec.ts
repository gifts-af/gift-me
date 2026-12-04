import { expect, test } from "@playwright/test";

// ALL-203: Settings > Paying for gifts > Payments on production. Read-only: it opens the list and,
// when the account has a card order, its receipt; nothing is bought or changed. Run with
// `pnpm live-check e2e-live/all-203-payments.spec.ts`.
test("Payments shows under the card, and a row opens its receipt", async ({ page }) => {
  await page.goto("/settings/paying");
  const payments = page.getByRole("region", { name: "Payments" });
  await expect(payments).toBeVisible();
  const rows = payments.getByRole("link");
  if ((await rows.count()) === 0) {
    await expect(payments).toContainText("No payments yet.");
    return;
  }
  await rows.first().click();
  await page.waitForURL(/\/settings\/paying\/[0-9a-f-]{36}$/);
  await expect(page.getByRole("list", { name: "What it cost" })).toBeVisible();
  await expect(page.getByRole("link", { name: "See the gift" })).toBeVisible();
});

test("an order id that isn't the account's is not found", async ({ page }) => {
  await page.goto("/settings/paying/00000000-0000-4000-8000-000000000000");
  await expect(page.getByText(/could not be found/i).first()).toBeVisible();
  await expect(page.getByRole("list", { name: "What it cost" })).toHaveCount(0);
});
