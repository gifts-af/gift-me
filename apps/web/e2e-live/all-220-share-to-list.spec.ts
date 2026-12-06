import { expect, test, type Page } from "@playwright/test";

// @costly: one Zinc product lookup per device (1¢ each)

// ALL-220: a product shared from the Amazon app (its share text, emoji and all)
// to giftsaf.com/lists?add=… opens on My list with its real name and price from
// Zinc, and one tap on Add to list saves it (1¢ on the app's Zinc key). The gift is removed again, so
// the list is left as it was. Run with
// `pnpm live-check e2e-live/all-220-share-to-list.spec.ts`. It names one real
// listing (ASIN B0G5Z36T3N, as all-141 does): if Amazon renames or removes it,
// swap in another product rather than reading the failure as a regression.

const SHARE =
  "Check out this deal on Amazon 🔥 SOULWIT Headband Protector 😍 https://www.amazon.com/dp/B0G5Z36T3N?ref=cm_sw_r_cso_cp_apin_dp_ALL220&th=1";
const card = (page: Page) => page.locator("article").filter({ hasText: /SOULWIT/ });

// Removes the gift if it's there; the Undo window waits while Undo has focus or the pointer (T74).
async function removeGift(page: Page) {
  await page.goto("/lists");
  while ((await card(page).count()) > 0) {
    await card(page).first().getByRole("button", { name: /remove/i }).click();
    await page.mouse.move(0, 0);
    await page.getByRole("heading", { level: 1, name: "My list" }).click();
    await expect(page.getByRole("button", { name: "Undo" })).toHaveCount(0, { timeout: 30_000 });
  }
  await expect(page.getByRole("status", { name: "Save status" })).toHaveText("Saved", { timeout: 20_000 });
}

test.beforeEach(async ({ page }) => removeGift(page));
test.afterEach(async ({ page }) => removeGift(page));

test("the Amazon app's share text opens My list and adds the product", async ({ page }) => {
  await page.goto(`/lists?add=${encodeURIComponent(SHARE)}`);
  // The real name and price arrive, and it waits for one tap on Add to list.
  await expect(page.getByLabel("Gift name")).toHaveValue(/^SOULWIT/, { timeout: 20_000 });
  await expect(page.getByLabel("Price")).not.toHaveValue("");
  await page.screenshot({ path: test.info().outputPath("share-details.png") });
  await page.getByRole("button", { name: "Add to list" }).click();
  await expect(page.getByText(/^Added SOULWIT.* to your list\.$/)).toBeVisible();
  await expect(page).toHaveURL(/\/lists$/);
  await expect(card(page)).toHaveCount(1);
  await expect(page.getByRole("status", { name: "Save status" })).toHaveText("Saved", { timeout: 20_000 });
  await page.screenshot({ path: test.info().outputPath("share-to-list.png") });
  // A refresh adds nothing more.
  await page.reload();
  await expect(card(page)).toHaveCount(1);
});
