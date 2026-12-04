import { mkdirSync } from "node:fs";
import path from "node:path";
import { expect, test, type Page } from "@playwright/test";
import { holdConnectOn } from "./connect-switch";
import { FAKE_PRODUCTS } from "./fake-zinc";
import { MIN_TAP_PX, phoneLayoutProblems, scrollsSideways } from "./phone-layout";
import { listBuyer, rest, seedRound, type ListBuyer } from "./rounds";
import { signIn } from "./sign-in";

// ALL-207: Buy on the round screen's "From their list", against the local Supabase and the fake
// Zinc (playwright.config.ts). list_buy_enabled is on for the run (global-setup.ts). One journey
// (T67): Jennifer's birthday round offers a fly rod; her cookie butter, on her list but not among
// the ideas, is bought from the round screen for this birthday and then shows under Your gifts.
// Who sees Buy, the labels and the too-late line are in round-screen.test.tsx; the money rules in
// list-buy-db.test.ts and pgTAP. The pictures are tagged @layout (T62).
test.skip(!!process.env.E2E_BASE_URL, "needs the fake Zinc and local Supabase");

const COOKIE_BUTTER = FAKE_PRODUCTS.listBuy;
const SHOTS = path.resolve(__dirname, "screenshots", "ALL-207");
const gift = { name: COOKIE_BUTTER.title, url: COOKIE_BUTTER.url, priceCents: COOKIE_BUTTER.priceCents, asin: COOKIE_BUTTER.productId };

// Card orders need paying by card on; card-payments.spec.ts turns it off for one test.
let release: (() => void) | null = null;
test.beforeEach(async ({}, info) => {
  info.setTimeout(120_000);
  release = await holdConnectOn();
});
test.afterEach(() => {
  release?.();
  release = null;
});

const buyButton = (page: Page) => page.getByRole("button", { name: `Buy ${COOKIE_BUTTER.title}` });

/** Jennifer's birthday round (50 days out, as listBuyer's occasion), offering one AI idea. */
async function birthdayRound(b: ListBuyer): Promise<string> {
  const [occasion] = await rest<{ id: string }[]>(`occasions?select=id&person_id=eq.${b.personId}`);
  const { roundId, ideaIds } = await seedRound(b.id, { personId: b.personId, occasionId: occasion.id }, { ideas: [{ title: "Fly rod", totalCents: 4000 }] });
  // A card buyer's round shows each idea's whole charge, from the goods total the idea run saves.
  await rest(`gift_ideas?id=eq.${ideaIds[0]}`, { method: "PATCH", body: { goods_cents: 4000 } });
  return roundId;
}

test("a gift from Jennifer's list, bought from her birthday round, shows under Your gifts", async ({ page }) => {
  const b = await listBuyer([gift]);
  const roundId = await birthdayRound(b);
  await signIn(page, b.creds);
  await page.goto(`/rounds/${roundId}`);

  // Buy beside Buy it yourself; loading the round checks no price (T80).
  await expect(page.getByText("Buy here, or at the store.")).toBeVisible();
  await expect(page.getByRole("link", { name: "Buy it yourself" })).toBeVisible();
  expect(await rest(`list_buy_checks?select=id&user_id=eq.${b.id}`)).toEqual([]);
  await buyButton(page).click();
  await expect(page.getByRole("heading", { name: "Buy this for Jennifer?" })).toBeVisible();
  // For is this round's birthday, never another occasion.
  await expect(page.getByLabel("For").locator("option:checked")).toHaveText(/^Birthday · /);
  await expect(page.getByText(/^Too late for/)).toHaveCount(0);

  await page.getByRole("button", { name: /^Buy now · \$/ }).click();
  await expect(page.getByRole("status").filter({ hasText: "Ordered for Jennifer's birthday." })).toBeVisible();
  // The refresh brings it into this round: under Your gifts, gone from From their list.
  await expect(page.getByRole("heading", { name: "Your gifts" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "From their list" })).toHaveCount(0);

  const orders = await rest<{ list_buy: boolean; status: string }[]>(`orders?select=list_buy,status&round_id=eq.${roundId}`);
  expect(orders).toEqual([expect.objectContaining({ list_buy: true })]);
  expect(orders[0].status).not.toBe("failed");
  await page.reload();
  await expect(page.getByRole("heading", { name: "Your gifts" })).toBeVisible();
  await expect(buyButton(page)).toHaveCount(0);
});

// ─── layout and pictures ─────────────────────────────────────────────────────

/** Light and dark pictures of the page as it is, for the ticket. */
async function pictures(page: Page, name: string, fullPage = true) {
  mkdirSync(SHOTS, { recursive: true });
  const project = test.info().project.name;
  for (const scheme of ["light", "dark"] as const) {
    await page.evaluate((dark) => document.documentElement.classList.toggle("dark", dark), scheme === "dark");
    await page.waitForTimeout(400); // the colour transitions
    await page.screenshot({ path: path.join(SHOTS, `${project}-${name}-${scheme}.png`), fullPage });
  }
  await page.evaluate(() => document.documentElement.classList.remove("dark"));
}

test("the round's From their list with Buy, and its Buy page, fit", { tag: "@layout" }, async ({ page }) => {
  const b = await listBuyer([gift, { name: "Hand-thrown mug", url: "https://shop.e2e.test/products/mug", priceCents: 3400 }]);
  const roundId = await birthdayRound(b);
  await signIn(page, b.creds);
  await page.goto(`/rounds/${roundId}`);
  await expect(buyButton(page)).toBeVisible();
  expect(await scrollsSideways(page)).toBe(0);
  for (const name of [`Buy ${COOKIE_BUTTER.title}`, "Buy Hand-thrown mug"]) {
    expect((await page.getByRole("button", { name }).boundingBox())!.height).toBeGreaterThanOrEqual(MIN_TAP_PX);
  }
  // The screen as the buyer sees it there: a full-page picture would put the sticky picks bar over the rows.
  await page.getByRole("heading", { name: "From their list" }).evaluate((h) => h.scrollIntoView({ block: "start" }));
  await pictures(page, "round-1-from-their-list", false);

  await buyButton(page).click();
  await expect(page.getByRole("heading", { name: "Buy this for Jennifer?" })).toBeVisible();
  expect(await phoneLayoutProblems(page)).toEqual([]);
  await pictures(page, "round-2-buy-page");

  // Back to the round as it was.
  await page.getByRole("button", { name: "‹ Jennifer's birthday" }).click();
  await expect(page.getByRole("heading", { name: "From their list" })).toBeVisible();
});
