import { expect, test, type Page } from "@playwright/test";
import { createFreshUser } from "./fresh-user";
import { phoneLayoutProblems } from "./phone-layout";
import { signIn } from "./sign-in";

// Sending a product from a phone's other apps to My list (ALL-220): a link
// shared to /lists?add=… (the iPhone Shortcut; Android's Share menu sends
// url, text and title) and a copied link. The demo
// Amazon product (B07FZ8S74R) is known from its link alone, so it's added in
// one tap with no store lookup. The rules in detail are the extractor's and
// the add panel's unit tests.

const ECHO = /^Echo Dot \(3rd Gen\)/;
const AMAZON_SHARE =
  "Check out this deal on Amazon 🔥 Echo Dot (3rd Gen) 🔊 https://www.amazon.com/dp/B07FZ8S74R?ref=cm_sw_r_cso_cp_apin_dp_ABC123&th=1";
const ETSY_SHARE =
  "Look what I found on Etsy: “Personalized Leather Wallet” https://www.etsy.com/listing/1234567890/personalized-leather-wallet?utm_source=Copy&utm_medium=ListingManager&share_time=1733500000000";

const shot = (page: Page, name: string) => page.screenshot({ path: test.info().outputPath(`${name}.png`) });
const saveStatus = (page: Page) => page.getByRole("status", { name: "Save status" });

test.describe("sharing a product to My list", { tag: "@layout" }, () => {
  test.beforeEach(async ({ page }) => {
    await signIn(page, await createFreshUser());
  });

  test("the Amazon app's share text opens the product, one tap saves it, and the address forgets it", async ({ page }) => {
    await page.goto(`/lists?add=${encodeURIComponent(AMAZON_SHARE)}`);
    // A link in the address can come from anyone, so it waits for one tap.
    await expect(page.getByLabel("Gift name")).toHaveValue(ECHO, { timeout: 20_000 });
    await expect(page.getByRole("button", { name: "Add to list" })).toBeFocused();
    await expect(page).toHaveURL(/\/lists$/);
    await shot(page, "shared-amazon-details");
    await page.getByRole("button", { name: "Add to list" }).click();
    await expect(page.getByText(/^Added Echo Dot \(3rd Gen\).* to your list\.$/)).toBeVisible();
    await expect(saveStatus(page)).toHaveText("Saved");
    // No layout check here: the gift card's own "View on Amazon" link predates this and is
    // under 44 px. The Paste link and copied-link tests check this page's new parts.
    await shot(page, "shared-amazon");
    // A refresh shows the saved gift once and adds nothing.
    await page.reload();
    await expect(page.getByRole("heading", { level: 3, name: ECHO })).toHaveCount(1);
    await expect(page.getByLabel("Gift name")).toHaveCount(0);
  });

  test("Paste link sits beside the add box, on one line, even at 320 px", async ({ page, isMobile }) => {
    await page.goto("/lists");
    const paste = page.getByRole("button", { name: "Paste link" });
    await expect(paste).toBeVisible();
    expect(await phoneLayoutProblems(page)).toEqual([]);
    await shot(page, "paste-button");
    if (isMobile) {
      // Under 360 px it moves under the box, so the box keeps room for a link.
      await page.setViewportSize({ width: 320, height: 640 });
      await expect(paste).toBeVisible();
      expect((await page.getByLabel("Paste a link").boundingBox())?.width).toBeGreaterThan(180);
      expect(await phoneLayoutProblems(page)).toEqual([]);
      await shot(page, "paste-button-320");
    }
  });

  test("a copied link is offered once the browser allows reading it", async ({ page, context, browserName }) => {
    // Only Chromium lets a page read the clipboard without a tap; Safari always needs Paste link.
    test.skip(browserName === "webkit", "Safari has no clipboard-read permission");
    await context.grantPermissions(["clipboard-read", "clipboard-write"]);
    await page.goto("/lists");
    await page.evaluate((text) => navigator.clipboard.writeText(text), AMAZON_SHARE);
    await page.reload();
    const offer = page.getByRole("group", { name: "Copied link" });
    await expect(offer).toContainText(/^Add Echo Dot \(3rd Gen\).*\?/);
    await expect(page.getByRole("button", { name: "Paste link" })).toHaveCount(0);
    expect(await phoneLayoutProblems(page)).toEqual([]);
    await shot(page, "copied-banner");
    if ((page.viewportSize()?.width ?? 0) < 640) {
      await page.setViewportSize({ width: 320, height: 640 });
      expect(await phoneLayoutProblems(page)).toEqual([]);
    }
    await offer.getByRole("button", { name: "Add", exact: true }).click();
    await expect(page.getByRole("heading", { level: 3, name: ECHO })).toBeVisible();
    await expect(offer).toHaveCount(0);
    // On the list now, so it isn't offered again.
    await expect(saveStatus(page)).toHaveText("Saved");
    await page.reload();
    await expect(page.getByRole("heading", { level: 3, name: ECHO })).toBeVisible();
    await expect(offer).toHaveCount(0);
  });
});

// Signed out, the same share lands on the guest list.
test("an Etsy share (Android's text) opens the details on a guest list", async ({ page }) => {
  await page.goto(`/lists?title=Wallet&text=${encodeURIComponent(ETSY_SHARE)}`);
  await expect(page.getByLabel("Gift name")).toHaveValue("Personalized Leather Wallet");
  await expect(page.getByLabel("Paste a link")).toHaveValue(/^https:\/\/www\.etsy\.com\/listing\/1234567890\//);
  await expect(page.getByLabel("Price")).toBeFocused();
  await expect(page).toHaveURL(/\/lists$/);
  await shot(page, "shared-etsy-guest");
});

test("shared text with no link stays in the box", async ({ page }) => {
  await page.goto(`/lists?add=${encodeURIComponent("Stanley tumbler in pink")}`);
  await expect(page.getByLabel("Paste a link")).toHaveValue("Stanley tumbler in pink");
  await expect(page.getByText("We couldn't find a link in that. Paste the product link.")).toBeVisible();
  await expect(page.getByLabel("Paste a link")).toBeFocused();
});

