import { mkdirSync } from "node:fs";
import path from "node:path";
import { expect, test, type Page } from "@playwright/test";
import { holdConnectOn } from "./connect-switch";
import { FAKE_PRODUCTS } from "./fake-zinc";
import { MIN_TAP_PX, phoneLayoutProblems, scrollsSideways } from "./phone-layout";
import { listBuyer, rest } from "./rounds";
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

test("Jennifer's cookie butter: Buy, Buy now, and it's claimed by you and ordered", async ({ page }) => {
  const b = await listBuyer([gift]);
  await signIn(page, b.creds);
  await page.goto(`/share/${b.token}`);

  // Buy is a button, never a link; loading the list checks no price.
  await buyButton(page).click();
  await expect(page.getByRole("heading", { name: "Buy this for Jennifer?" })).toBeVisible();
  await expect(page.getByRole("list", { name: "What it costs" })).toContainText("Most you'll pay");
  expect(await rest(`gift_rounds?select=id&person_id=eq.${b.personId}`)).toEqual([]);

  await page.getByRole("button", { name: /^Buy now · about \$/ }).click();
  await expect(page.getByRole("status").filter({ hasText: "Ordered for Jennifer's birthday." })).toBeVisible();
  await expect(page.getByRole("link", { name: "See it in Gifts in progress" })).toHaveAttribute("href", "/gifts");
  await expect(page.getByText("Claimed by you · Ordered")).toBeVisible();

  // One round, one list_buy order, and one claim, by the buyer; still so after a reload.
  const [round] = await rest<{ id: string }[]>(`gift_rounds?select=id&person_id=eq.${b.personId}`);
  const orders = await rest<{ list_buy: boolean; status: string }[]>(`orders?select=list_buy,status&round_id=eq.${round.id}`);
  expect(orders).toEqual([expect.objectContaining({ list_buy: true })]);
  expect(orders[0].status).not.toBe("failed");
  await page.reload();
  await expect(page.getByText("Claimed by you · Ordered")).toBeVisible();
  await expect(buyButton(page)).toHaveCount(0);
});

// ─── layout and pictures ─────────────────────────────────────────────────────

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

test("the list with Buy and the Buy page fit, and two refusals", { tag: "@layout" }, async ({ page }) => {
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

  // No address for Jennifer or the buyer: a link to add hers that comes back here (AC-17).
  const n = await listBuyer([gift], { address: false });
  await signIn(page, n.creds);
  await page.goto(`/share/${n.token}`);
  await buyButton(page).click();
  await expect(page.getByRole("link", { name: "Add Jennifer's address" })).toHaveAttribute("href", new RegExp(`next=${encodeURIComponent(`/share/${n.token}`)}`));
  expect(await phoneLayoutProblems(page)).toEqual([]);
  await pictures(page, "4-refused-no-address");
});
