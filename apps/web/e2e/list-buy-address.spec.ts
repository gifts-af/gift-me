import { mkdirSync } from "node:fs";
import path from "node:path";
import { expect, test, type Locator, type Page } from "@playwright/test";
import { holdConnectOn } from "./connect-switch";
import { FAKE_PRODUCTS } from "./fake-zinc";
import { phoneLayoutProblems } from "./phone-layout";
import { listBuyer, rest } from "./rounds";
import { signIn } from "./sign-in";

// The Buy sheet asks for a missing address in place and prices at where the gift ships, against
// the local Supabase and the fake Zinc (playwright.config.ts). Jennifer has no address, and neither
// does the buyer: the sheet opens anyway, the address is typed in its "Where should it go?" dialog,
// the Total re-prices for it, and Buy now buys without leaving. Each figure and refusal is in
// sheet.test.tsx and the local-db tests (list-buy, quote); the pictures at the end are @layout (T62).
test.skip(!!process.env.E2E_BASE_URL, "needs the fake Zinc and local Supabase");

const COOKIE_BUTTER = FAKE_PRODUCTS.listBuy;
const SHOTS = path.resolve(__dirname, "screenshots", "ALL-215");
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

type Address = { first: string; last: string; street: string; city: string; state: string; zip: string };
const NEW_YORK: Address = { first: "Jennifer", last: "Allen", street: "350 5th Ave", city: "New York", state: "NY", zip: "10118" };
const TEXAS: Address = { first: "Aaron", last: "Buyer", street: "500 Congress Ave", city: "Austin", state: "TX", zip: "78701" };

const buyButton = (page: Page) => page.getByRole("button", { name: `Buy ${COOKIE_BUTTER.title}` });
const shipsTo = (page: Page) => page.getByRole("button", { name: /^Ships to/ });
const shipDialog = (page: Page) => page.getByRole("dialog", { name: "Where should it go?" });
const costs = (page: Page) => page.getByRole("list", { name: "What it costs" });
const total = (page: Page) => costs(page).locator("li").filter({ hasText: /^Total/ });
const buyNow = (page: Page) => page.getByRole("button", { name: /^Buy now · \$/ });

const cents = (text: string) => Math.round(Number(text.replace(/,/g, "")) * 100);
const totalCents = async (page: Page) => cents((await total(page).textContent())!.match(/\$([\d,]+\.\d\d)/)![1]);
/** The "never more than" the page shows: its own line when above the Total, else the Total itself. */
async function shownMaxCents(page: Page) {
  const m = (await costs(page).textContent())!.match(/never charge more than \$([\d,]+\.\d\d)/);
  return m ? cents(m[1]) : totalCents(page);
}

async function fillAddress(form: Locator, a: Address) {
  await form.getByLabel("First name").fill(a.first);
  await form.getByLabel("Last name").fill(a.last);
  await form.getByLabel("Street address").fill(a.street);
  await form.getByLabel("City").fill(a.city);
  await form.getByLabel("State").selectOption(a.state);
  await form.getByLabel("ZIP code").fill(a.zip);
}

/** Opens the sheet for Jennifer's cookie butter, for a buyer and a Jennifer with no address. */
async function openSheet(page: Page) {
  const b = await listBuyer([gift], { address: false });
  await signIn(page, b.creds);
  await page.goto(`/share/${b.token}`);
  await buyButton(page).click();
  await expect(page.getByRole("heading", { name: "Buy this for Jennifer?" })).toBeVisible();
  await expect(shipsTo(page)).toHaveAccessibleName(/Add Jennifer's address/);
  return b;
}

/** Waits for the quote for a new ship-to: the Total changes and Buy now is enabled again. */
async function repriced(page: Page, from: number) {
  await expect.poll(() => totalCents(page)).not.toBe(from);
  await expect(buyNow(page)).toBeEnabled();
}

test("a buyer types Jennifer's address on the Buy sheet, sees the Total change, keeps the note, and buys for Jennifer", async ({ page }) => {
  const b = await openSheet(page);
  const flat = await totalCents(page);

  // A note first: typing the address must not lose it.
  await page.getByRole("button", { name: /^Gift note/ }).click();
  await page.getByLabel("Gift note (optional)").fill("Happy birthday, Jen!");

  // Buy now with no address asks for it here, sending nothing.
  await buyNow(page).click();
  const dialog = shipDialog(page);
  await expect(dialog).toBeVisible();
  await expect(dialog.getByRole("radio", { name: "Jennifer's address" })).toBeChecked();
  await expect(dialog.getByText("Jennifer doesn't have an address yet. Add it once and we'll remember it.")).toBeVisible();
  expect(await rest(`gift_rounds?select=id&person_id=eq.${b.personId}`)).toEqual([]);

  await fillAddress(dialog, NEW_YORK);
  await dialog.getByRole("button", { name: "Ship here" }).click();
  await expect(dialog).toHaveCount(0);
  await expect(shipsTo(page)).toHaveAccessibleName(/Jennifer · New York, NY/);
  await repriced(page, flat);
  await expect(page.getByLabel("Gift note (optional)")).toHaveValue("Happy birthday, Jen!");

  const shown = await shownMaxCents(page);
  await buyNow(page).click();
  await expect(page.getByRole("status").filter({ hasText: "Ordered for Jennifer's birthday." })).toBeVisible();

  // Shipped to Jennifer at the typed address, held at the "never more than" the page showed, and
  // the address saved on Jennifer.
  const [round] = await rest<{ id: string }[]>(`gift_rounds?select=id&person_id=eq.${b.personId}`);
  const orders = await rest<{ ship_to: string; ship_city: string; ship_state: string; max_charge_cents: number; gift_message: string | null }[]>(
    `orders?select=ship_to,ship_city,ship_state,max_charge_cents,gift_message&round_id=eq.${round.id}`,
  );
  expect(orders).toEqual([{ ship_to: "recipient", ship_city: "New York", ship_state: "NY", max_charge_cents: shown, gift_message: "Happy birthday, Jen!" }]);
  expect(await rest(`people?select=address_line1,city,state,zip&id=eq.${b.personId}`, { profile: "public" })).toEqual([
    { address_line1: NEW_YORK.street, city: "New York", state: "NY", zip: "10118" },
  ]);
});

test("a buyer with no address in Settings sends it to themselves", async ({ page }) => {
  const b = await openSheet(page);
  const flat = await totalCents(page);

  await shipsTo(page).click();
  const dialog = shipDialog(page);
  await dialog.getByRole("radio", { name: "My address" }).check();
  await fillAddress(dialog, TEXAS);
  await dialog.getByRole("button", { name: "Ship here" }).click();
  await expect(dialog).toHaveCount(0);
  await expect(shipsTo(page)).toHaveAccessibleName(/You · Austin, TX/);
  await repriced(page, flat);

  const shown = await shownMaxCents(page);
  await buyNow(page).click();
  await expect(page.getByRole("status").filter({ hasText: "Ordered for Jennifer's birthday." })).toBeVisible();

  const [round] = await rest<{ id: string }[]>(`gift_rounds?select=id&person_id=eq.${b.personId}`);
  expect(await rest(`orders?select=ship_to,ship_state,max_charge_cents&round_id=eq.${round.id}`)).toEqual([
    { ship_to: "buyer", ship_state: "TX", max_charge_cents: shown },
  ]);
  // Saved in Settings, not shared; Jennifer still has none.
  expect(await rest(`account_addresses?select=address_line1,city,state,share_for_gifts&user_id=eq.${b.id}`, { profile: "public" })).toEqual([
    { address_line1: TEXAS.street, city: "Austin", state: "TX", share_for_gifts: false },
  ]);
  expect(await rest(`people?select=address_line1&id=eq.${b.personId}`, { profile: "public" })).toEqual([{ address_line1: null }]);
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

test("the Buy sheet's row and dialog fit, light and dark", { tag: "@layout" }, async ({ page }) => {
  await openSheet(page);
  const flat = await totalCents(page);
  expect(await phoneLayoutProblems(page)).toEqual([]);
  await pictures(page, "1-add-address");

  await shipsTo(page).click();
  const dialog = shipDialog(page);
  await expect(dialog.getByLabel("Street address")).toBeVisible();
  await fillAddress(dialog, NEW_YORK);
  expect(await phoneLayoutProblems(page)).toEqual([]);
  // The dialog is fixed to the screen, so a full-page picture would cut it off.
  await pictures(page, "2-dialog-form", false);

  await dialog.getByRole("button", { name: "Ship here" }).click();
  await expect(dialog).toHaveCount(0);
  await repriced(page, flat);
  expect(await phoneLayoutProblems(page)).toEqual([]);
  await pictures(page, "3-ready-to-buy");
});
