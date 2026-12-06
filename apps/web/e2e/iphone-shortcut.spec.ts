import { expect, test } from "@playwright/test";
import { createFreshUser } from "./fresh-user";
import { phoneLayoutProblems } from "./phone-layout";
import { signIn } from "./sign-in";

// The "Get the Save to GiftsAF shortcut" link under My list's add box, read from
// app_settings iphone_shortcut_url (set for the run in global-setup.ts). It shows
// on an iPhone and nowhere else; hidden while the setting is empty is in GiftApp's
// component tests and the live check (e2e-live/all-220-iphone-shortcut.spec.ts).
test.skip(!!process.env.E2E_BASE_URL, "needs the run's local setting");

const LINK = { name: "Install the iPhone shortcut", exact: true };

test("My list links to the iPhone Shortcut on an iPhone only, on one line", { tag: "@layout" }, async ({ page }) => {
  await signIn(page, await createFreshUser());
  await page.goto("/lists");
  await expect(page.getByLabel("Paste a link")).toBeEnabled();

  if (test.info().project.name !== "iphone") {
    await expect(page.getByRole("link", LINK)).toHaveCount(0);
    return;
  }
  const link = page.getByRole("link", LINK);
  await expect(link).toHaveAttribute("href", "https://www.icloud.com/shortcuts/e2e-save-to-giftsaf");
  // One line of 13 px text: a wrap would roughly double the text's height.
  const textHeight = await link.evaluate((a) => {
    const range = document.createRange();
    range.selectNodeContents(a);
    return range.getClientRects().length;
  });
  expect(textHeight).toBe(1);
  expect(await phoneLayoutProblems(page)).toEqual([]);
  await page.screenshot({ path: test.info().outputPath("my-list-iphone.png") });
});

test("a guest on an iPhone sees it too", async ({ page }) => {
  await page.goto("/lists");
  await expect(page.getByRole("link", LINK)).toBeVisible();
});
