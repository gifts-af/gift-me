import { expect, test, type Page } from "@playwright/test";
import { createFreshUser } from "./fresh-user";
import { phoneLayoutProblems } from "./phone-layout";
import { signIn } from "./sign-in";

// The "Install the iPhone shortcut" link under My list's add box, read from
// app_settings iphone_shortcut_url (set for the run in global-setup.ts). It shows
// on an iPhone and nowhere else, until it's used (My list opened through a share,
// as the Shortcut does with ?add=) or dismissed with its ✕: remembered on the
// account when signed in, on the device for a guest. Hidden while the setting is
// empty is in GiftApp's component tests and the live check
// (e2e-live/all-220-iphone-shortcut.spec.ts).
test.skip(!!process.env.E2E_BASE_URL, "needs the run's local setting");

const LINK = { name: "Install the iPhone shortcut", exact: true };
const DISMISS = { name: "Hide the iPhone shortcut tip" };
// The Home Screen tip shows in the same place when the Shortcut line doesn't:
// one tip per phone.
const HOME_TIP = { name: "Add GiftsAF to your Home Screen" };

// Each of the tip's buttons sits on one line.
async function oneLineButtons(page: Page, names: string[]) {
  for (const name of names) {
    const lines = await page.getByRole("button", { name, exact: true }).evaluate((b) => {
      const range = document.createRange();
      range.selectNodeContents(b);
      return range.getClientRects().length;
    });
    expect(lines, name).toBe(1);
  }
}

async function openMyList(page: Page, query = "") {
  await page.goto(`/lists${query}`);
  await expect(page.getByLabel("Paste a link")).toBeEnabled();
}

test("My list links to the iPhone Shortcut on an iPhone only, on one line", { tag: "@layout" }, async ({ page }) => {
  await signIn(page, await createFreshUser());
  await openMyList(page);

  const project = test.info().project.name;
  if (project !== "iphone") {
    await expect(page.getByRole("link", LINK)).toHaveCount(0);
    await expect(page.getByRole("button", DISMISS)).toHaveCount(0);
    if (project === "desktop") {
      await expect(page.getByRole("heading", HOME_TIP)).toHaveCount(0);
      return;
    }
    // Android: the Home Screen tip instead, worded for the Share menu.
    await expect(page.getByRole("heading", HOME_TIP)).toBeVisible();
    await expect(page.getByText(/shows up in your Share menu/)).toBeVisible();
    await oneLineButtons(page, ["Not now"]);
    expect(await phoneLayoutProblems(page)).toEqual([]);
    await page.screenshot({ path: test.info().outputPath("my-list-android.png") });
    // Not now is remembered on the device (the same key Give uses).
    await page.getByRole("button", { name: "Not now" }).click();
    await expect(page.getByRole("heading", HOME_TIP)).toHaveCount(0);
    await openMyList(page);
    await expect(page.getByRole("heading", HOME_TIP)).toHaveCount(0);
    return;
  }
  await expect(page.getByRole("heading", HOME_TIP)).toHaveCount(0);
  const link = page.getByRole("link", LINK);
  // It opens the how-to page, whose Get the shortcut opens iCloud (iphone-shortcut-page.spec.ts).
  await expect(link).toHaveAttribute("href", "/iphone-shortcut");
  // One line each: a wrap would give the text more than one box.
  const lines = await link.evaluate((a) => {
    const range = document.createRange();
    range.selectNodeContents(a);
    return range.getClientRects().length;
  });
  expect(lines).toBe(1);
  const dismiss = page.getByRole("button", DISMISS);
  await expect(dismiss).toBeVisible();
  const box = await dismiss.boundingBox();
  expect(box && Math.min(box.width, box.height)).toBeGreaterThanOrEqual(44);
  expect(await phoneLayoutProblems(page)).toEqual([]);
  await page.screenshot({ path: test.info().outputPath("my-list-iphone.png") });
  await link.click();
  await expect(page.getByRole("heading", { level: 1, name: "Save gifts from any app" })).toBeVisible();
});

test.describe("signed in, remembered on the account", () => {
  test("tapping ✕ hides it, on this phone and the next", async ({ page, browser }) => {
    const user = await createFreshUser();
    await signIn(page, user);
    await openMyList(page);
    await page.getByRole("button", DISMISS).click();
    await expect(page.getByRole("link", LINK)).toHaveCount(0);
    await expect(page.getByText(/Share menu/)).toHaveCount(0);
    // With the Shortcut line gone, the Home Screen tip takes its place.
    await expect(page.getByRole("heading", HOME_TIP)).toBeVisible();

    await openMyList(page);
    await expect(page.getByRole("link", LINK)).toHaveCount(0);
    await page.screenshot({ path: test.info().outputPath("my-list-iphone-dismissed.png") });

    // Another phone: a fresh browser with nothing on the device.
    const other = await browser.newContext({ ...test.info().project.use });
    try {
      const second = await other.newPage();
      await signIn(second, user);
      await openMyList(second);
      await expect(second.getByRole("link", LINK)).toHaveCount(0);
    } finally {
      await other.close();
    }
  });

  test("arriving through the Shortcut hides it for good", async ({ page }) => {
    await signIn(page, await createFreshUser());
    await openMyList(page, `?add=${encodeURIComponent("Stanley tumbler")}`);
    await expect(page.getByRole("link", LINK)).toHaveCount(0);
    await openMyList(page);
    await expect(page.getByRole("link", LINK)).toHaveCount(0);
  });
});

test.describe("as a guest, remembered on the device", () => {
  test("shows, then tapping ✕ hides it", async ({ page }) => {
    await openMyList(page);
    await expect(page.getByRole("link", LINK)).toBeVisible();
    await page.getByRole("button", DISMISS).click();
    await expect(page.getByRole("link", LINK)).toHaveCount(0);
    // A guest gets the Home Screen tip in its place too.
    await expect(page.getByRole("heading", HOME_TIP)).toBeVisible();
    await openMyList(page);
    await expect(page.getByText(/Share menu/)).toHaveCount(0);
  });

  test("arriving through the Shortcut hides it, and signing in carries that to the account", async ({ page, browser }) => {
    await openMyList(page, `?add=${encodeURIComponent("Stanley tumbler")}`);
    await expect(page.getByRole("link", LINK)).toHaveCount(0);
    await openMyList(page);
    await expect(page.getByRole("link", LINK)).toHaveCount(0);

    const user = await createFreshUser();
    await signIn(page, user);
    await openMyList(page);
    await expect(page.getByRole("link", LINK)).toHaveCount(0);

    // The account now remembers it: another phone doesn't show it either.
    const other = await browser.newContext({ ...test.info().project.use });
    try {
      const second = await other.newPage();
      await signIn(second, user);
      await openMyList(second);
      await expect(second.getByLabel("Paste a link")).toBeEnabled();
      await expect(second.getByRole("link", LINK)).toHaveCount(0);
    } finally {
      await other.close();
    }
  });
});
