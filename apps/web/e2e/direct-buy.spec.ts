import { mkdirSync } from "node:fs";
import path from "node:path";
import { expect, test, type Page } from "@playwright/test";
import { holdConnectOn } from "./connect-switch";
import { FAKE_PRODUCTS } from "./fake-zinc";
import { MIN_TAP_PX, phoneLayoutProblems, scrollsSideways } from "./phone-layout";
import { listBuyer, rest } from "./rounds";
import { session, signIn } from "./sign-in";

// Buy on a saved gift: the direct buy (ALL-207, T111), against the local Supabase and the fake
// Zinc, with direct_buy_enabled on for the run (global-setup.ts). One journey (T67): a trivet saved
// for Jennifer with its link only, bought from Saved gifts, then "Ordered", and still saved. Who
// sees Buy, and AI ideas' Buy, are in the component and gating tests (saved-gifts.test.tsx,
// ideas-screen.test.tsx, direct-gate.test.ts, ideas-buy-gate.test.ts). The pictures are tagged
// @layout (T62).
test.skip(!!process.env.E2E_BASE_URL, "needs the fake Zinc and local Supabase");

const TRIVET = FAKE_PRODUCTS.directBuy;
const COOKIE_BUTTER = FAKE_PRODUCTS.listBuy;
const SHOTS = path.resolve(__dirname, "screenshots", "ALL-207");

let release: (() => void) | null = null;
test.beforeEach(async ({}, info) => {
  info.setTimeout(120_000);
  release = await holdConnectOn();
});
test.afterEach(() => {
  release?.();
  release = null;
});

/** A card buyer whose Jennifer has a trivet saved with its link (no product id), and a note with none. */
async function withSaved() {
  const b = await listBuyer([{ name: COOKIE_BUTTER.title, url: COOKIE_BUTTER.url, priceCents: COOKIE_BUTTER.priceCents, asin: COOKIE_BUTTER.productId }]);
  // As the buyer saves them: the table takes rows only from its owner.
  await rest("saved_gifts", {
    method: "POST",
    token: (await session(b.creds)).access_token,
    body: [
      { person_id: b.personId, name: TRIVET.title, price_cents: TRIVET.priceCents, product_url: TRIVET.url },
      { person_id: b.personId, name: "Baking class", price_cents: 6000, product_url: null },
    ],
  });
  return b;
}

const buyButton = (page: Page) => page.getByRole("button", { name: `Buy ${TRIVET.title}` });

test("Jennifer's saved trivet: Buy, Buy now, and it reads Ordered, still saved", async ({ page }) => {
  const b = await withSaved();
  await signIn(page, b.creds);
  await page.goto(`/people/${b.personId}/saved-gifts`);

  // Buy on the gift with a link only (decision D), and loading the screen checks no price (T80).
  await expect(buyButton(page)).toBeVisible();
  await expect(page.getByRole("button", { name: "Buy Baking class" })).toHaveCount(0);
  expect(await rest(`list_buy_checks?select=id&user_id=eq.${b.id}`)).toEqual([]);

  await buyButton(page).click();
  await expect(page.getByRole("heading", { name: "Buy this for Jennifer?" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Saved gifts for Jennifer" })).toBeHidden();
  await page.getByRole("button", { name: /^Buy now · \$/ }).click();
  await expect(page.getByText("Ordered for Jennifer's birthday.")).toBeVisible();
  await expect(page.getByRole("heading", { name: "Saved gifts for Jennifer" })).toBeVisible();
  await expect(page.getByText("Ordered", { exact: true })).toBeVisible();

  // A direct buy: one order with its own cap, a `direct` idea, and the saved gift kept (AC-10).
  const [round] = await rest<{ id: string }[]>(`gift_rounds?select=id&person_id=eq.${b.personId}`);
  expect(await rest(`orders?select=list_buy&round_id=eq.${round.id}`)).toEqual([{ list_buy: true }]);
  expect(await rest(`gift_ideas?select=source,retailer_product_id&round_id=eq.${round.id}`)).toEqual([{ source: "direct", retailer_product_id: TRIVET.productId }]);
  expect(await rest(`saved_gifts?select=name&person_id=eq.${b.personId}&product_url=not.is.null`)).toEqual([{ name: TRIVET.title }]);
  await page.reload();
  await expect(page.getByText("Ordered", { exact: true })).toBeVisible();
  await expect(buyButton(page)).toHaveCount(0);
});

/** Light and dark pictures of the page as it is, for the ticket. */
async function pictures(page: Page, name: string) {
  mkdirSync(SHOTS, { recursive: true });
  const project = test.info().project.name;
  for (const scheme of ["light", "dark"] as const) {
    await page.evaluate((dark) => document.documentElement.classList.toggle("dark", dark), scheme === "dark");
    await page.waitForTimeout(400); // the colour transitions
    await page.screenshot({ path: path.join(SHOTS, `${project}-${name}-${scheme}.png`), fullPage: true });
  }
  await page.evaluate(() => document.documentElement.classList.remove("dark"));
}

test("Saved gifts with Buy, its Buy page, and an AI idea's Buy, fit", { tag: "@layout" }, async ({ page }) => {
  const b = await withSaved();
  // An AI idea from Jennifer's last idea run, as an idea run saves it.
  await rest("gift_ideas", {
    method: "POST",
    body: {
      user_id: b.id,
      person_id: b.personId,
      title: "Cedar spice rack",
      retailer: "amazon",
      retailer_product_id: "B0E2ESPICE",
      product_url: "https://www.amazon.com/dp/B0E2ESPICE",
      price_cents: 2499,
      goods_cents: 2799,
      est_total_cents: 2999,
      arrive_by: null,
      reason: "She bakes every weekend.",
      over_budget: false,
      rank: 1,
      source: "generated",
      list_item_id: null,
    },
  });
  await signIn(page, b.creds);
  await page.goto(`/people/${b.personId}/saved-gifts`);
  await expect(buyButton(page)).toBeVisible();
  expect(await scrollsSideways(page)).toBe(0);
  expect((await buyButton(page).boundingBox())!.height).toBeGreaterThanOrEqual(MIN_TAP_PX);
  expect(await phoneLayoutProblems(page)).toEqual([]);
  await pictures(page, "saved-1-with-buy");

  await buyButton(page).click();
  await expect(page.getByRole("heading", { name: "Buy this for Jennifer?" })).toBeVisible();
  expect(await phoneLayoutProblems(page)).toEqual([]);
  await pictures(page, "saved-2-buy-page");
  await page.getByRole("button", { name: "‹ Saved gifts" }).click();
  await expect(page.getByRole("heading", { name: "Saved gifts for Jennifer" })).toBeVisible();

  // Gift ideas: the AI idea's Buy beside Save, as the filled button.
  await page.goto(`/people/${b.personId}/ideas`);
  const aiBuy = page.getByRole("button", { name: "Buy Cedar spice rack" });
  await expect(aiBuy).toBeVisible();
  expect(await scrollsSideways(page)).toBe(0);
  expect((await aiBuy.boundingBox())!.height).toBeGreaterThanOrEqual(MIN_TAP_PX);
  await pictures(page, "ideas-3-ai-idea-buy");
});
