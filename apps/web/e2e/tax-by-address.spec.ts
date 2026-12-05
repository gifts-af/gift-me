import { mkdirSync } from "node:fs";
import path from "node:path";
import { expect, test, type Locator, type Page } from "@playwright/test";
import { holdConnectOn } from "./connect-switch";
import { createFreshUser } from "./fresh-user";
import { cardBuyer, personFor, rest, seedRound } from "./rounds";
import { addGiftIdea, priceIdea, saveMyAddress } from "./seed";
import { signIn } from "./sign-in";

// Tax by address, against the local Supabase and the fake Zinc (playwright.config.ts). A card
// buyer's buy screen re-prices for wherever the gift ships, and the card hold is what it showed;
// saving a person's address re-prices their open ideas. The rates are the seeded table's (T116):
// New York 8.54%, Texas 8.20%, Louisiana 10.13% and California 9.03%, each plus the 1-point
// buffer, Oregon 0; the flat 8% before anywhere is known. The fees are the seeded settings'
// (margin 45¢, Zinc 100¢, card 2.9% + 30¢). What each figure is, and every refusal, is in
// confirm-screen-card.test.tsx, quote-db.test.ts and approve-tax-db.test.ts.
test.skip(!!process.env.E2E_BASE_URL, "needs the fake Zinc and local Supabase");

const SHOTS = path.resolve(__dirname, "screenshots", "ALL-214");
const ZINC_FEE = 100;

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

/**
 * A card buyer whose Settings address is in Texas, and Sam with no address and a round awaiting
 * approval with one pick saved at the flat 8%: $50.00, no shipping, $4.00 tax.
 */
async function samsRound(o: { priceCents: number; budgetCents: number | null; overBudgetPct?: number }) {
  const b = await cardBuyer(await createFreshUser());
  if (o.overBudgetPct !== undefined) {
    await rest(`accounts?user_id=eq.${b.id}`, { method: "PATCH", body: { over_budget_pct: o.overBudgetPct } });
  }
  await saveMyAddress(b.id, { first: "Pat", last: "Buyer", street: "500 Congress Ave", city: "Austin", state: "TX", zip: "78701" });
  const sam = await personFor(b.id, "Sam", { noAddress: true });
  const { roundId, ideaIds } = await seedRound(b.id, sam, {
    budgetCents: o.budgetCents,
    ideas: [{ title: "Fly-tying kit", totalCents: o.priceCents }],
  });
  await priceIdea(ideaIds[0], { priceCents: o.priceCents, taxCents: Math.round(o.priceCents * 0.08), zincFeeCents: ZINC_FEE });
  return { b, personId: sam.personId, roundId, ideaId: ideaIds[0] };
}

type Address = { first: string; last: string; street: string; city: string; state: string; zip: string };
const NEW_YORK: Address = { first: "Sam", last: "Rivera", street: "350 5th Ave", city: "New York", state: "NY", zip: "10118" };
const OREGON: Address = { first: "Sam", last: "Rivera", street: "1120 SW 5th Ave", city: "Portland", state: "OR", zip: "97204" };
const LOUISIANA: Address = { first: "Sam", last: "Rivera", street: "700 Decatur St", city: "New Orleans", state: "LA", zip: "70116" };
const CALIFORNIA: Address = { first: "Sam", last: "Rivera", street: "1 Market St", city: "San Francisco", state: "CA", zip: "94105" };

const shipsTo = (page: Page) => page.getByRole("button", { name: /^Ships to/ });
const total = (page: Page) => page.getByRole("list", { name: "What it costs" }).locator("li").filter({ hasText: /^Total/ });
const shipDialog = (page: Page) => page.getByRole("dialog", { name: "Where should it go?" });

async function fillAddress(form: Locator, a: Address) {
  await form.getByLabel("First name").fill(a.first);
  await form.getByLabel("Last name").fill(a.last);
  await form.getByLabel("Street address").fill(a.street);
  await form.getByLabel("City").fill(a.city);
  await form.getByLabel("State").selectOption(a.state);
  await form.getByLabel("ZIP code").fill(a.zip);
}

/** Types an address for Sam, or another address, in the Ships to dialog, and ships there. */
async function shipToTyped(page: Page, radio: "Sam's address" | "Another address", a: Address) {
  await shipsTo(page).click();
  const dialog = shipDialog(page);
  await dialog.getByRole("radio", { name: radio }).check();
  await fillAddress(dialog, a);
  await dialog.getByRole("button", { name: "Ship here" }).click();
  await expect(dialog).toHaveCount(0);
}

/** A phone-width light picture of the buy screen, for the ticket. */
async function picture(page: Page, name: string) {
  mkdirSync(SHOTS, { recursive: true });
  await page.screenshot({ path: path.join(SHOTS, `${test.info().project.name}-${name}-light.png`), fullPage: true });
}

test("a card buyer's buy screen re-prices for New York, Texas and Oregon, and the card hold is New York's figure (AC-9, AC-9b, AC-9c, AC-9e, AC-11)", async ({
  page,
}) => {
  const { b, roundId, ideaId } = await samsRound({ priceCents: 5000, budgetCents: null });
  await signIn(page, b.creds);
  await page.goto(`/rounds/${roundId}/buy?ideas=${ideaId}`);

  // Nowhere known yet: the saved flat 8% (AC-9).
  await expect(total(page)).toHaveText(/\$57\.42/);
  await expect(page.getByRole("button", { name: "Buy now · $57.42" })).toBeVisible();

  // A New York address typed for Sam: 9.54% (AC-9b).
  await shipToTyped(page, "Sam's address", NEW_YORK);
  await expect(shipsTo(page)).toHaveAccessibleName(/Sam · New York, NY/);
  await expect(total(page)).toHaveText(/\$58\.21/);

  // The buyer's own address in Settings, Texas: 9.20% (AC-9c).
  await shipsTo(page).click();
  await shipDialog(page).getByRole("radio", { name: "My address" }).check();
  await shipDialog(page).getByRole("button", { name: "Done" }).click();
  await expect(shipsTo(page)).toHaveAccessibleName(/You · Austin, TX/);
  await expect(total(page)).toHaveText(/\$58\.04/);

  // Another address, in Oregon, which has no sales tax (AC-9e).
  await shipToTyped(page, "Another address", OREGON);
  await expect(shipsTo(page)).toHaveAccessibleName(/Portland, OR/);
  await expect(total(page)).toHaveText(/\$53\.30/);
  await picture(page, "1-buy-oregon");

  // Back to New York, and Buy now.
  await shipToTyped(page, "Sam's address", NEW_YORK);
  await expect(total(page)).toHaveText(/\$58\.21/);
  await picture(page, "2-buy-new-york");
  // With no budget the most it can charge is the Total itself, so the page shows no separate cap.
  const shown = Math.round(Number((await total(page).textContent())!.match(/\$([\d,]+\.\d\d)/)![1].replace(",", "")) * 100);
  await expect(page.getByText(/never charge more than/)).toHaveCount(0);
  const buy = page.getByRole("button", { name: "Buy now · $58.21" });
  await expect(buy).toBeEnabled();
  await buy.click();
  await expect(page.getByRole("status").filter({ hasText: "Ordered" })).toBeVisible();

  // The card hold is what the page showed for New York (AC-11).
  const orders = await rest<{ ship_state: string; max_charge_cents: number }[]>(`orders?select=ship_state,max_charge_cents&round_id=eq.${roundId}`);
  expect(orders).toEqual([{ ship_state: "NY", max_charge_cents: shown }]);
  expect(shown).toBe(5821);
});

test("a pick within budget at 8% is over it in Louisiana, so the button says Buy anyway (AC-9f)", async ({ page }) => {
  const { b, roundId, ideaId } = await samsRound({ priceCents: 9000, budgetCents: 10200, overBudgetPct: 10 });
  await signIn(page, b.creds);
  await page.goto(`/rounds/${roundId}/buy?ideas=${ideaId}`);

  await expect(page.getByRole("button", { name: "Buy now · $101.91" })).toBeVisible();

  await shipToTyped(page, "Sam's address", LOUISIANA);
  await expect(total(page)).toHaveText(/\$104\.81/);
  await expect(page.getByText("$2.81 over Sam's $102 budget.")).toBeVisible();
  await expect(page.getByRole("button", { name: "Buy anyway · $104.81" })).toBeVisible();
  expect(await rest(`orders?select=id&round_id=eq.${roundId}`)).toEqual([]);
});

test("saving a California address on Sam's page re-prices Sam's Gift ideas (AC-8)", async ({ page }) => {
  const b = await cardBuyer(await createFreshUser());
  const sam = await personFor(b.id, "Sam", { noAddress: true });
  const ideaId = await addGiftIdea(b.id, sam.personId, { title: "Fly-tying kit", priceCents: 5000, taxCents: 400, zincFeeCents: ZINC_FEE });
  await signIn(page, b.creds);

  // A card buyer sees the whole charge: $54.00 at 8% with the fees is $57.42.
  await page.goto(`/people/${sam.personId}/ideas`);
  await expect(page.getByText("About $57.42 with shipping, tax and fee")).toBeVisible();

  await page.goto(`/people/${sam.personId}/address`);
  const section = page.locator("#address");
  await section.getByRole("button", { name: "Add an address" }).click();
  await fillAddress(section, CALIFORNIA);
  await section.getByRole("button", { name: "Save address" }).click();
  await expect(section.getByText("San Francisco, CA 94105")).toBeVisible();

  // California's 10.03% on $50.00 is $5.02: $55.02 with the fees is $58.47.
  await page.goto(`/people/${sam.personId}/ideas`);
  await expect(page.getByText("About $58.47 with shipping, tax and fee")).toBeVisible();
  expect(await rest(`gift_ideas?select=est_tax_cents,goods_cents,est_total_cents&id=eq.${ideaId}`)).toEqual([
    { est_tax_cents: 502, goods_cents: 5502, est_total_cents: 5602 },
  ]);
});
