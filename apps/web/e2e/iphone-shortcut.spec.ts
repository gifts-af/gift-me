import { expect, test, type Page } from "@playwright/test";
import { createFreshUser } from "./fresh-user";
import { phoneLayoutProblems } from "./phone-layout";
import { signIn } from "./sign-in";

// The iPhone shortcut tip under My list's add box ("Found something in Amazon or
// Safari?" with 1-min setup and Not now, the same card as the Home Screen tip), read from
// app_settings iphone_shortcut_url (set for the run in global-setup.ts). It shows
// on an iPhone and nowhere else, until it's used (My list opened through a share,
// as the Shortcut does with ?add=) or dismissed with Not now: remembered on the
// account when signed in, on the device for a guest. Hidden while the setting is
// empty is in GiftApp's component tests and the live check
// (e2e-live/all-220-iphone-shortcut.spec.ts).
test.skip(!!process.env.E2E_BASE_URL, "needs the run's local setting");

const LINK = { name: "1-min setup", exact: true };
const SHORTCUT_TIP = { name: "Found something in Amazon or Safari?" };
// The Home Screen tip shows in the same place when the Shortcut tip doesn't:
// one tip per phone. On Android it leads with sharing; an iPhone keeps the steps.
const HOME_TIP = { name: "Add GiftsAF to your Home Screen" };
const ANDROID_TIP = { name: "Add gifts from any app" };

// The shortcut tip's Not now (the Home Screen tip has one too).
const dismissOf = (page: Page) => page.getByRole("region", SHORTCUT_TIP).getByRole("button", { name: "Not now" });

// Each of the tip's buttons and links sits on one line, at 375 px and at 320 px.
async function oneLineButtons(page: Page, names: string[]) {
  for (const name of names) {
    const lines = await page.getByRole("region").getByText(name, { exact: true }).evaluate((b) => {
      const range = document.createRange();
      range.selectNodeContents(b);
      return range.getClientRects().length;
    });
    expect(lines, name).toBe(1);
  }
}

// The tip's buttons sit side by side: Not now never drops to its own row.
async function oneRow(page: Page, names: string[]) {
  const tops = [];
  for (const name of names) tops.push((await page.getByRole("region").getByText(name, { exact: true }).boundingBox())!.y);
  expect(new Set(tops.map(Math.round)).size, names.join(" + ")).toBe(1);
}

async function openMyList(page: Page, query = "") {
  await page.goto(`/lists${query}`);
  await expect(page.getByLabel("Paste a link")).toBeEnabled();
}

test("My list shows the iPhone shortcut tip on an iPhone only, fitting 320 px", { tag: "@layout" }, async ({ page }) => {
  await signIn(page, await createFreshUser());
  await openMyList(page);

  const project = test.info().project.name;
  if (project !== "iphone") {
    await expect(page.getByRole("link", LINK)).toHaveCount(0);
    await expect(page.getByRole("heading", SHORTCUT_TIP)).toHaveCount(0);
    if (project === "desktop") {
      await expect(page.getByRole("heading", ANDROID_TIP)).toHaveCount(0);
      return;
    }
    // Android: the Home Screen tip instead, in the same card, leading with sharing.
    await expect(page.getByRole("heading", ANDROID_TIP)).toBeVisible();
    await expect(page.getByText(/shows up in your Share menu/)).toBeVisible();
    // Chrome's install offer adds Install beside Not now (not fired on localhost).
    await page.evaluate(() => {
      window.dispatchEvent(Object.assign(new Event("beforeinstallprompt", { cancelable: true }), { prompt: () => Promise.resolve() }));
    });
    await expect(page.getByRole("button", { name: "Install" })).toBeVisible();
    for (const width of [375, 320]) {
      await page.setViewportSize({ width, height: 812 });
      await oneLineButtons(page, ["Install", "Not now"]);
      await oneRow(page, ["Install", "Not now"]);
      expect(await phoneLayoutProblems(page)).toEqual([]);
      await page.screenshot({ path: test.info().outputPath(`my-list-android-${width}.png`) });
    }
    // Not now is remembered on the device (the same key Give uses).
    await page.getByRole("button", { name: "Not now" }).click();
    await expect(page.getByRole("heading", ANDROID_TIP)).toHaveCount(0);
    await openMyList(page);
    await expect(page.getByRole("heading", ANDROID_TIP)).toHaveCount(0);
    return;
  }
  await expect(page.getByRole("heading", HOME_TIP)).toHaveCount(0);
  await expect(page.getByRole("heading", SHORTCUT_TIP)).toBeVisible();
  await expect(page.getByText(/Save to GiftsAF/)).toBeVisible();
  const link = page.getByRole("link", LINK);
  // It opens the how-to page, whose Get the shortcut opens iCloud (iphone-shortcut-page.spec.ts).
  await expect(link).toHaveAttribute("href", "/iphone-shortcut");
  for (const width of [375, 320]) {
    await page.setViewportSize({ width, height: 812 });
    // One line each: a wrap would give the text more than one box.
    await oneLineButtons(page, ["1-min setup", "Not now"]);
    await oneRow(page, ["1-min setup", "Not now"]);
    for (const tap of [link, dismissOf(page)]) {
      const box = await tap.boundingBox();
      expect(box && box.height).toBeGreaterThanOrEqual(44);
    }
    expect(await phoneLayoutProblems(page)).toEqual([]);
    await page.screenshot({ path: test.info().outputPath(`my-list-iphone-${width}.png`) });
  }
  await link.click();
  await expect(page.getByRole("heading", { level: 1, name: "Save gifts from any app" })).toBeVisible();
});

test.describe("signed in, remembered on the account", () => {
  test("tapping Not now hides it, on this phone and the next", async ({ page, browser }) => {
    const user = await createFreshUser();
    await signIn(page, user);
    await openMyList(page);
    await dismissOf(page).click();
    await expect(page.getByRole("link", LINK)).toHaveCount(0);
    await expect(page.getByRole("heading", SHORTCUT_TIP)).toHaveCount(0);
    // With the Shortcut tip gone, the Home Screen tip takes its place.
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
  test("shows, then tapping Not now hides it", async ({ page }) => {
    await openMyList(page);
    await expect(page.getByRole("link", LINK)).toBeVisible();
    await dismissOf(page).click();
    await expect(page.getByRole("link", LINK)).toHaveCount(0);
    // A guest gets the Home Screen tip in its place too.
    await expect(page.getByRole("heading", HOME_TIP)).toBeVisible();
    await openMyList(page);
    await expect(page.getByRole("heading", SHORTCUT_TIP)).toHaveCount(0);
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
