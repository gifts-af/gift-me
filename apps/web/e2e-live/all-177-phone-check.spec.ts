import { expect, test } from "@playwright/test";

// ALL-177: Settings > Paying for gifts refuses a phone number Zinc can't use and saves a real one,
// on production. It changes the account's phone: put the original back afterwards (the QA account
// had none, 2026-12-05; restore with SQL). Nothing is bought. Run with
// `pnpm live-check e2e-live/all-177-phone-check.spec.ts`.

test("a fictional 555 number is refused, a real-shaped one is saved", async ({ page }) => {
  await page.goto("/settings/paying");
  const phone = page.getByLabel("Your phone");
  await expect(phone).toBeVisible();

  await phone.fill("555 555 0100");
  await page.getByRole("button", { name: "Save phone" }).click();
  await expect(page.getByRole("alert").filter({ hasText: "Enter a valid" })).toHaveText("Enter a valid 10-digit US phone number.");
  await phone.scrollIntoViewIfNeeded();
  await page.screenshot({ path: test.info().outputPath("refused.png") });

  await phone.fill("212 555 1234");
  await page.getByRole("button", { name: "Save phone" }).click();
  await expect(page.getByRole("status").filter({ hasText: "Saved" })).toBeVisible();
  await page.screenshot({ path: test.info().outputPath("saved.png") });
  await page.reload();
  await expect(page.getByLabel("Your phone")).toHaveValue("(212) 555-1234");
});
