import { mkdirSync } from "node:fs";
import path from "node:path";
import { expect, test, type Page } from "@playwright/test";
import { holdConnectOn } from "./connect-switch";
import { FAKE_PRODUCTS } from "./fake-zinc";
import { MIN_TAP_PX, phoneLayoutProblems, scrollsSideways } from "./phone-layout";
import { listBuyer, rest } from "./rounds";
import { signIn } from "./sign-in";

// Buy on a list gift among Gift ideas: the list buy (list-buy.spec.ts) from another page, against
// the local Supabase and the fake Zinc. One journey (T67): Jennifer's cookie butter, an idea from
// her list, bought from her Gift ideas, then "Ordered". Who sees Buy is in the component and gating
// tests (ideas-screen.test.tsx, ideas-buy-gate.test.ts). The pictures are tagged @layout (T62).
test.skip(!!process.env.E2E_BASE_URL, "needs the fake Zinc and local Supabase");

const COOKIE_BUTTER = FAKE_PRODUCTS.listBuy;
const SHOTS = path.resolve(__dirname, "screenshots", "ALL-207");
const gift = { name: COOKIE_BUTTER.title, url: COOKIE_BUTTER.url, priceCents: COOKIE_BUTTER.priceCents, asin: COOKIE_BUTTER.productId };

let release: (() => void) | null = null;
test.beforeEach(async ({}, info) => {
  info.setTimeout(120_000);
  release = await holdConnectOn();
});
test.afterEach(() => {
  release?.();
  release = null;
});

/** A buyer whose Jennifer's last idea run found her cookie butter on her list, beside an AI idea. */
async function withIdeas() {
  const b = await listBuyer([gift]);
  const idea = (rank: number, o: { title: string; productId: string; url: string; source: string; listItemId: string | null }) => ({
    user_id: b.id,
    person_id: b.personId,
    title: o.title,
    retailer: "amazon",
    retailer_product_id: o.productId,
    product_url: o.url,
    price_cents: COOKIE_BUTTER.priceCents,
    goods_cents: COOKIE_BUTTER.priceCents + 300,
    est_total_cents: COOKIE_BUTTER.priceCents + 300,
    arrive_by: null,
    reason: rank === 1 ? "It's on her list." : "She bakes every weekend.",
    over_budget: false,
    rank,
    source: o.source,
    list_item_id: o.listItemId,
  });
  // As an idea run saves them; the run itself is suggest-ideas.spec.ts's.
  await rest("gift_ideas", {
    method: "POST",
    body: [
      idea(1, { title: COOKIE_BUTTER.title, productId: COOKIE_BUTTER.productId, url: COOKIE_BUTTER.url, source: "list", listItemId: b.itemIds[0] }),
      idea(2, { title: "Cake tester", productId: "B0E2ECAKE1", url: "https://www.amazon.com/dp/B0E2ECAKE1", source: "generated", listItemId: null }),
    ],
  });
  return b;
}

const buyButton = (page: Page) => page.getByRole("button", { name: `Buy ${COOKIE_BUTTER.title}` });

test("Jennifer's cookie butter among her gift ideas: Buy, Buy now, and it's ordered", async ({ page }) => {
  const b = await withIdeas();
  await signIn(page, b.creds);
  await page.goto(`/people/${b.personId}/ideas`);

  // Buy on the list gift, and on the AI idea too while the direct buy is on (global-setup.ts);
  // loading the screen checks no price (T80).
  await expect(buyButton(page)).toBeVisible();
  await expect(page.getByRole("button", { name: "Buy Cake tester" })).toBeVisible();
  expect(await rest(`list_buy_checks?select=id&user_id=eq.${b.id}`)).toEqual([]);

  await buyButton(page).click();
  await expect(page.getByRole("heading", { name: "Buy this for Jennifer?" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Gift ideas for Jennifer" })).toBeHidden();
  await page.getByRole("button", { name: /^Buy now · \$/ }).click();
  await expect(page.getByText("Ordered for Jennifer's birthday.")).toBeVisible();
  await expect(page.getByRole("heading", { name: "Gift ideas for Jennifer" })).toBeVisible();
  await expect(page.getByText("Ordered", { exact: true })).toBeVisible();

  // A list buy: one order, its own cap, and the gift claimed by the buyer.
  const [round] = await rest<{ id: string }[]>(`gift_rounds?select=id&person_id=eq.${b.personId}`);
  expect(await rest(`orders?select=list_buy&round_id=eq.${round.id}`)).toEqual([{ list_buy: true }]);
  expect(await rest(`gift_claims?select=claimer_id&item_id=eq.${b.itemIds[0]}`, { profile: "lists" })).toEqual([{ claimer_id: b.id }]);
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
    await page.screenshot({ path: path.join(SHOTS, `${project}-ideas-${name}-${scheme}.png`), fullPage: true });
  }
  await page.evaluate(() => document.documentElement.classList.remove("dark"));
}

test("Gift ideas with Buy, and its Buy page, fit", { tag: "@layout" }, async ({ page }) => {
  const b = await withIdeas();
  await signIn(page, b.creds);
  await page.goto(`/people/${b.personId}/ideas`);
  await expect(buyButton(page)).toBeVisible();
  expect(await scrollsSideways(page)).toBe(0);
  expect((await buyButton(page).boundingBox())!.height).toBeGreaterThanOrEqual(MIN_TAP_PX);
  await pictures(page, "1-with-buy");

  await buyButton(page).click();
  await expect(page.getByRole("heading", { name: "Buy this for Jennifer?" })).toBeVisible();
  expect(await phoneLayoutProblems(page)).toEqual([]);
  await pictures(page, "2-buy-page");
  await page.getByRole("button", { name: "‹ Gift ideas" }).click();
  await expect(page.getByRole("heading", { name: "Gift ideas for Jennifer" })).toBeVisible();
});
