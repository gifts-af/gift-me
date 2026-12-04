import { expect, type Page, test } from "@playwright/test";
import { signIn } from "./sign-in";
import { TEST_USER } from "./test-user";

// ALL-46: the public home page and the guided tour.
test("a signed-out visitor sees the home page at / on a phone", { tag: "@layout" }, async ({ page }) => {
  await page.goto("/");
  await expect(page).toHaveURL(/\/$/);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("An AI that shops for your people. Only with your yes.");
  await expect(page.getByText(/Lots is broken/)).toHaveCount(0);
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  expect(overflow).toBeLessThanOrEqual(0);
});

// ALL-209: the message hero leads, with a real list beside it; the list pitch follows the real screens.
const messageHero = (page: Page) => page.locator("section", { has: page.getByRole("heading", { level: 1 }) });
const listHero = (page: Page) => page.locator("section", { has: page.getByRole("heading", { level: 2, name: "Your wish list, one text away." }) });

// Computer-width layout runs on desktop Chrome only, and phone-width layout on
// the phones, each at its own project's screen size (ALL-118).
test("on a computer the list hook sits beside its sample card", { tag: "@layout" }, async ({ page, isMobile }) => {
  test.skip(isMobile, "a computer layout");
  await page.goto("/");
  const text = await page.getByTestId("list-hook-text").boundingBox();
  const preview = await page.getByTestId("list-preview").boundingBox();
  expect(text && preview).toBeTruthy();
  expect(preview!.x).toBeGreaterThan(text!.x + text!.width - 1);
  expect(preview!.y).toBeLessThan(text!.y + text!.height);
});

// A computer shows the list card beside the message; a phone puts it right under the button.
test("the hero's list card sits beside the message, or under it on a phone", { tag: "@layout" }, async ({ page }) => {
  const { width } = page.viewportSize()!;
  await page.goto("/");
  const heading = (await page.getByRole("heading", { level: 1 }).boundingBox())!;
  const start = (await messageHero(page).getByRole("link", { name: /^(Get started free|Start a list free)$/ }).boundingBox())!;
  const card = (await page.getByRole("complementary", { name: "Gift lists" }).boundingBox())!;
  if (width >= 768) {
    expect(card.x).toBeGreaterThan(heading.x + heading.width - 1);
    expect(card.y).toBeLessThan(start.y + start.height);
  } else {
    expect(card.y).toBeGreaterThan(start.y + start.height - 1);
  }
  // The picture for the theme on show (the other one is hidden).
  await expect(page.getByRole("complementary", { name: "Gift lists" }).locator("img:visible")).toHaveCount(1);
});

// Following a dark or light phone is theme.spec.ts's job (ALL-118).

// ALL-61: on a computer the tour uses two columns, caption left and phone right;
// on a phone it stays one column: caption, then the screen, then the buttons.
// ALL-71: the list tour uses the same frame, so the same rules.
for (const tour of ["/tour", "/tour/list"]) {
  test(`the tour at ${tour} lays out for this screen`, { tag: "@layout" }, async ({ page }) => {
    const { width } = page.viewportSize()!;
    await page.goto(tour);
    await page.getByRole("button", { name: "Next", exact: true }).click();
    const caption = (await page.getByRole("heading", { level: 1 }).boundingBox())!;
    const screen = (await page.getByTestId("tour-screen").boundingBox())!;
    const next = (await page.getByRole("button", { name: "Next", exact: true }).boundingBox())!;
    if (width >= 768) {
      expect(screen.x).toBeGreaterThan(caption.x + caption.width - 1);
      expect(screen.x).toBeGreaterThan(next.x + next.width - 1);
      expect(next.y).toBeLessThan(screen.y + screen.height);
    } else {
      expect(screen.y).toBeGreaterThan(caption.y + caption.height - 1);
      expect(next.y).toBeGreaterThan(screen.y + screen.height - 1);
    }
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    expect(overflow).toBeLessThanOrEqual(0);
  });
}

// The home hero no longer links the tour (owner, 2026-12-04), but /tour still works.
test("take the tour, then sign in", async ({ page }) => {
  await page.goto("/tour");
  for (let i = 0; i < 6; i++) {
    // exact: under `pnpm dev` the Next.js dev tools button also matches "Next".
    await page.getByRole("button", { name: "Next", exact: true }).click();
  }
  await expect(page.getByText("Step 7 of 7")).toBeVisible();
  await page.getByRole("link", { name: "Already have an account? Sign in" }).click();
  await page.getByLabel("Email").fill(TEST_USER.email);
  // eslint-disable-next-line no-restricted-syntax -- this tests the tour's "Already have an account? Sign in" form
  await page.getByLabel("Password").fill(TEST_USER.password);
  await page.getByRole("button", { name: "Sign in" }).click();
  // A browser that's never opened Give lands on your own list (T98).
  await expect(page.getByRole("region", { name: "My list" })).toBeVisible();
});

test("take the list tour from the home page", async ({ page }) => {
  await page.goto("/");
  await listHero(page).getByRole("link", { name: "Take the tour" }).click();
  await expect(page).toHaveURL(/\/tour\/list$/);
  for (let i = 0; i < 4; i++) {
    await page.getByRole("button", { name: "Next", exact: true }).click();
  }
  await expect(page.getByText("Step 5 of 5")).toBeVisible();
  await page.getByRole("link", { name: "Start your list, free" }).click();
  await expect(page).toHaveURL(/\/auth\/sign-up$/);
  await expect(page.getByRole("button", { name: "Continue with Google" })).toBeVisible();
});

test("signed out, the list half leads to sign-up, and nothing says invite only (AC-1, AC-2)", async ({ page }) => {
  for (const path of ["/", "/tour", "/tour/list", "/auth/login", "/auth/sign-up"]) {
    await page.goto(path);
    await expect(page.getByRole("main")).toBeVisible();
    await expect(page.locator("body")).not.toContainText(/invite only/i);
  }
  await page.goto("/");
  await expect(page.getByRole("banner").getByRole("link", { name: "Sign in", exact: true })).toHaveAttribute("href", "/auth/login");
  await listHero(page).getByRole("link", { name: "Start your list, free" }).click();
  await expect(page).toHaveURL(/\/auth\/sign-up$/);
});

test("the hero's start button goes to sign-up, and the old request page redirects there (AC-12, AC-13)", async ({ page }) => {
  await page.goto("/");
  // Get started free while the concierge is open, Start a list free while it's closed.
  const start = messageHero(page).getByRole("link", { name: /^(Get started free|Start a list free)$/ });
  await expect(start).toHaveAttribute("href", /^\/auth\/sign-up/);
  await expect(page.getByRole("button", { name: /request/i })).toHaveCount(0);
  await page.goto("/request-access");
  await expect(page).toHaveURL(/\/auth\/sign-up\?next=(%2F|\/)give$/);
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  expect(overflow).toBeLessThanOrEqual(0);
});

// The feedback box opening, and Esc closing it, are
// component tests in components/home/__tests__/overlays.test.tsx (ALL-118).

// ALL-54: the logo stays exactly where it is on the home page, at each
// project's own width: a phone's and a computer's.
test("the logo stays put across pages", { tag: "@layout" }, async ({ page }) => {
  const logo = page.getByRole("img", { name: "GiftsAF" }).first();
  const spot = async (path: string) => {
    await page.goto(path);
    const box = await logo.boundingBox();
    return box && { x: Math.round(box.x), y: Math.round(box.y) };
  };
  const home = await spot("/");
  expect(await spot("/tour")).toEqual(home);

  await signIn(page);
  await page.goto("/give");
  await expect(page.getByRole("heading", { name: "People" })).toBeVisible();
  expect(await spot("/give")).toEqual(home);

  // The list: the logo is in the same spot at every width (ALL-95).
  await page.goto("/lists");
  await expect(page.getByRole("region", { name: "My list" })).toBeVisible();
  expect(await spot("/lists")).toEqual(home);
  expect(await spot("/settings")).toEqual(home);
});
