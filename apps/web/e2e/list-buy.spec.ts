import { mkdirSync } from "node:fs";
import path from "node:path";
import { expect, test, type Page } from "@playwright/test";
import { holdConnectOn } from "./connect-switch";
import { FAKE_PRODUCTS } from "./fake-zinc";
import { createFreshUser } from "./fresh-user";
import { MIN_TAP_PX, phoneLayoutProblems, scrollsSideways } from "./phone-layout";
import { listBuyer, rest, rpcAs } from "./rounds";
import { signIn } from "./sign-in";

// ALL-196: buying a gift straight from someone's list, against the local Supabase and the fake
// Zinc (playwright.config.ts), which prices the gift on the app's key and takes the card order.
// list_buy_enabled is on for the run (global-setup.ts). One journey through the main path (T67):
// Jennifer's cookie butter, bought from her list, then "Claimed by you · Ordered". Who sees Buy,
// each refusal's words and the For picker are in the component tests (list-buy.test.tsx,
// buy-gating.test.ts); the money rules in the local-db tests and pgTAP. The pictures at the end
// are tagged @layout (T62).
test.skip(!!process.env.E2E_BASE_URL, "needs the fake Zinc and local Supabase");

const COOKIE_BUTTER = FAKE_PRODUCTS.listBuy;
const SHOTS = path.resolve(__dirname, "screenshots", "ALL-196");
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

const checksOf = (userId: string) => rest<{ id: string }[]>(`list_buy_checks?select=id&user_id=eq.${userId}`);

test("Jennifer's cookie butter: Buy, Buy now, and it's claimed by you and ordered", async ({ page, browser, baseURL }) => {
  const b = await listBuyer([gift]);
  await signIn(page, b.creds);
  await page.goto(`/share/${b.token}`);

  // Buy is a button, never a link; loading the list checks no price (T80).
  await expect(buyButton(page)).toBeVisible();
  expect(await checksOf(b.id)).toEqual([]);
  await buyButton(page).click();
  await expect(page.getByRole("heading", { name: "Buy this for Jennifer?" })).toBeVisible();
  await expect(page.getByRole("list", { name: "What it costs" })).toContainText("we'll never charge more than");
  expect(await rest(`gift_rounds?select=id&person_id=eq.${b.personId}`)).toEqual([]);

  await page.getByRole("button", { name: /^Buy now · \$/ }).click();
  await expect(page.getByRole("status").filter({ hasText: "Ordered for Jennifer's birthday." })).toBeVisible();
  await expect(page.getByRole("link", { name: "See it in Gifts in progress" })).toHaveAttribute("href", "/gifts");
  await expect(page.getByText("Claimed by you · Ordered")).toBeVisible();

  // One round, one list_buy order, and one claim, by the buyer; still so after a reload.
  const [round] = await rest<{ id: string }[]>(`gift_rounds?select=id&person_id=eq.${b.personId}`);
  const orders = await rest<{ list_buy: boolean; status: string }[]>(`orders?select=list_buy,status&round_id=eq.${round.id}`);
  expect(orders).toEqual([expect.objectContaining({ list_buy: true })]);
  expect(orders[0].status).not.toBe("failed");
  const claims = await rest<{ claimer_id: string }[]>(`gift_claims?select=claimer_id&item_id=eq.${b.itemIds[0]}`, { profile: "lists" });
  expect(claims).toEqual([{ claimer_id: b.id }]);
  await page.reload();
  await expect(page.getByText("Claimed by you · Ordered")).toBeVisible();
  await expect(buyButton(page)).toHaveCount(0);

  // Anyone else on the list sees who claimed it, and nothing about the order (AC-14a).
  const other = await browser.newContext({ baseURL });
  const otherPage = await other.newPage();
  await signIn(otherPage, await createFreshUser("Sam"));
  await otherPage.goto(`/share/${b.token}`);
  await expect(otherPage.getByText("Claimed by Aaron")).toBeVisible();
  await expect(otherPage.getByText(/Ordered/)).toHaveCount(0);
  await other.close();
});

// ─── layout and pictures ─────────────────────────────────────────────────────

/** Light and dark pictures of the page as it is, for the ticket. */
async function pictures(page: Page, name: string, dir = SHOTS) {
  mkdirSync(dir, { recursive: true });
  const project = test.info().project.name;
  for (const scheme of ["light", "dark"] as const) {
    await page.evaluate((dark) => document.documentElement.classList.toggle("dark", dark), scheme === "dark");
    await page.waitForTimeout(400); // the colour transitions
    await page.screenshot({ path: path.join(dir, `${project}-${name}-${scheme}.png`), fullPage: true });
  }
  await page.evaluate(() => document.documentElement.classList.remove("dark"));
}

test("the list with Buy and the Buy page fit, a refused store, and no address yet",{ tag: "@layout" }, async ({ page }) => {
  const b = await listBuyer([gift, { name: "Hand-thrown mug", url: "https://shop.e2e.test/products/mug", priceCents: 3400 }]);
  await signIn(page, b.creds);
  await page.goto(`/share/${b.token}`);
  await expect(buyButton(page)).toBeVisible();
  // The Buy row: no sideways scroll, and Buy as easy to tap as Claim. (The list's own small
  // links, the person's name and "View on …", predate Buy and aren't checked here.)
  expect(await scrollsSideways(page)).toBe(0);
  for (const name of [`Buy ${COOKIE_BUTTER.title}`, `Claim ${COOKIE_BUTTER.title}`]) {
    expect((await page.getByRole("button", { name }).boundingBox())!.height).toBeGreaterThanOrEqual(MIN_TAP_PX);
  }
  await pictures(page, "1-list-with-buy");

  await buyButton(page).click();
  await expect(page.getByRole("heading", { name: "Buy this for Jennifer?" })).toBeVisible();
  await expect(page.getByLabel("For")).toBeVisible();
  expect(await phoneLayoutProblems(page)).toEqual([]);
  await pictures(page, "2-buy-page");

  // A store we can't buy from: its page and Claim instead (AC-15).
  await page.getByRole("button", { name: "‹ Jennifer's list" }).click();
  await page.getByRole("button", { name: "Buy Hand-thrown mug" }).click();
  await expect(page.getByText("We can't buy from this store. Buy it on their site.")).toBeVisible();
  expect(await phoneLayoutProblems(page)).toEqual([]);
  await pictures(page, "3-refused-store");

  // No address for Jennifer or the buyer: the Buy page opens anyway and asks for hers in place
  // (list-buy-address.spec.ts types it and buys).
  const n = await listBuyer([gift], { address: false });
  await signIn(page, n.creds);
  await page.goto(`/share/${n.token}`);
  await buyButton(page).click();
  await expect(page.getByRole("button", { name: /^Ships to/ })).toHaveAccessibleName(/Add Jennifer's address/);
  expect(await phoneLayoutProblems(page)).toEqual([]);
  await pictures(page, "4-no-address");
});

// ─── ALL-207: Buy in the "Going to buy it?" box, and on a list not linked yet ─────

const SHOTS_207 = path.resolve(__dirname, "screenshots", "ALL-207");

test("the box's Buy opens the Buy page; an unlinked list's Buy says to add them, and linking makes it buy", { tag: "@layout" }, async ({ page }) => {
  const b = await listBuyer([gift]);
  await signIn(page, b.creds);
  await page.goto(`/share/${b.token}`);

  // Tapping the gift's store link opens "Going to buy it?", with Buy first.
  await page.getByRole("link", { name: /View on Amazon/ }).click();
  const box = page.getByRole("dialog");
  await expect(box.getByRole("heading", { name: "Going to buy it?" })).toBeVisible();
  await expect(box.getByRole("button", { name: `Buy ${COOKIE_BUTTER.title}` })).toBeVisible();
  await expect(box.getByRole("link", { name: /^Open on Amazon\s*\(opens in a new tab\)$/ })).toBeVisible();
  await expect(box.getByText("Buy it through GiftsAF, or on Amazon and claim it here so nobody else buys it too.")).toBeVisible();
  // The box: no sideways scroll, and Buy as easy to tap as the store link. (The list's own small
  // links behind the box predate it and aren't checked here.)
  expect(await scrollsSideways(page)).toBe(0);
  for (const control of [box.getByRole("button", { name: `Buy ${COOKIE_BUTTER.title}` }), box.getByRole("link", { name: /Open on Amazon/ })]) {
    expect((await control.boundingBox())!.height).toBeGreaterThanOrEqual(MIN_TAP_PX);
  }
  await pictures(page, "1-box-with-buy", SHOTS_207);
  expect(await checksOf(b.id)).toEqual([]);
  await box.getByRole("button", { name: `Buy ${COOKIE_BUTTER.title}` }).click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(page.getByRole("heading", { name: "Buy this for Jennifer?" })).toBeVisible();
  await expect(page.getByRole("list", { name: "What it costs" })).toContainText("Total");
  expect(await checksOf(b.id)).toHaveLength(1);

  // The same buyer, the list unlinked from Jennifer: Buy shows and says why, looking nothing up (T111 B).
  await rpcAs(b.creds, "lists", "unlink_person", { p_person_id: b.personId });
  await page.goto(`/share/${b.token}`);
  await expect(buyButton(page)).toBeVisible();
  await buyButton(page).click();
  await expect(page.getByRole("status").filter({ hasText: /^Add Jennifer.* to your people to buy this\.$/ })).toBeVisible();
  await expect(page.getByRole("button", { name: /Buy now/ })).toHaveCount(0);
  expect(await checksOf(b.id)).toHaveLength(1);
  expect(await phoneLayoutProblems(page)).toEqual([]);
  await pictures(page, "2-unlinked-explain", SHOTS_207);

  // Linking from that page brings the list back with Buy that buys for her.
  await page.getByRole("button", { name: "Link to Jennifer" }).click();
  await expect(page.getByText("is in your people")).toBeVisible();
  await buyButton(page).click();
  await expect(page.getByRole("heading", { name: "Buy this for Jennifer?" })).toBeVisible();
  await expect(page.getByLabel("For")).toBeVisible();
});
