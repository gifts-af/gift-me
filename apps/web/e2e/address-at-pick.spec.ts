import { mkdirSync } from "node:fs";
import path from "node:path";
import { expect, test, type Locator, type Page } from "@playwright/test";
import { holdConnectOn } from "./connect-switch";
import { createFreshUser } from "./fresh-user";
import { phoneLayoutProblems } from "./phone-layout";
import { cardBuyer, personFor, readyBuyer, rest, seedRound } from "./rounds";
import type { Credentials } from "./sign-in";
import { signIn } from "./sign-in";

// The address asked for at the pick, against the local Supabase and the fake Zinc
// (playwright.config.ts; global-setup.ts turns buying on). Ideas no longer wait for an address,
// so a buyer can reach the buy screen for someone with none: the Ships to row asks for it, and
// the "Where should it go?" dialog takes it without leaving the page. One journey for the
// person's address, as a card buyer (how every production account pays), and one for the buyer's
// own, as a wallet buyer, so both ways of paying go through the dialog (T67). What the screen
// shows in every state is in confirm-screen.test.tsx and confirm-screen-card.test.tsx, and what's
// saved and refused in purchase.test.ts. The pictures are tagged @layout (T62).
test.skip(!!process.env.E2E_BASE_URL, "needs the fake Zinc and local Supabase");

const SHOTS = path.resolve(__dirname, "screenshots", "ALL-213");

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
 * A buyer (a card buyer with a saved card unless `wallet`), and Sam with no address and a round
 * awaiting approval with one $30 idea.
 */
async function samWithNoAddress(o: { wallet?: true } = {}): Promise<{ b: { creds: Credentials; id: string }; personId: string; roundId: string; ideaId: string }> {
  const creds = await createFreshUser();
  const b = o.wallet ? await readyBuyer(creds) : await cardBuyer(creds);
  const sam = await personFor(b.id, "Sam", { noAddress: true });
  const { roundId, ideaIds } = await seedRound(b.id, sam, {
    budgetCents: 5000,
    ideas: [{ title: "Fly-tying kit", totalCents: 3000, goodsCents: 3000 }],
  });
  return { b, personId: sam.personId, roundId, ideaId: ideaIds[0] };
}

const shipsTo = (page: Page) => page.getByRole("button", { name: /^Ships to/ });
// "Buy now · $…" for a card buyer (the whole charge), "Buy now · about $30" for a wallet buyer.
const buyNow = (page: Page) => page.getByRole("button", { name: /^Buy now · / });

async function fillAddress(dialog: Locator, a: { first: string; last: string; street: string; city: string; state: string; zip: string }) {
  await dialog.getByLabel("First name").fill(a.first);
  await dialog.getByLabel("Last name").fill(a.last);
  await dialog.getByLabel("Street address").fill(a.street);
  await dialog.getByLabel("City").fill(a.city);
  await dialog.getByLabel("State").selectOption(a.state);
  await dialog.getByLabel("ZIP code").fill(a.zip);
}

type OrderRow = { funding_mode: string; ship_to: string; address_source: string | null; ship_city: string; ship_state: string; gift_message: string | null };
const ordersOf = (roundId: string) =>
  rest<OrderRow[]>(`orders?select=funding_mode,ship_to,address_source,ship_city,ship_state,gift_message&round_id=eq.${roundId}`);

test("a card buyer types Sam's address on the buy screen, keeps the note, and the gift is bought for Sam and the address saved on Sam (AC-6, AC-6b, AC-6c)", async ({
  page,
}) => {
  const { b, personId, roundId, ideaId } = await samWithNoAddress();
  await signIn(page, b.creds);
  await page.goto(`/rounds/${roundId}/buy?ideas=${ideaId}`);

  // The row asks for Sam's address (AC-6), above the saved card and the whole charge.
  await expect(shipsTo(page)).toHaveAccessibleName(/Ships to.*Add Sam's address/);
  await expect(buyNow(page)).toHaveAccessibleName(/^Buy now · \$\d/);

  // A note first, then Buy now with nowhere to ship: the dialog opens on Sam's form and nothing is ordered (AC-6b).
  await page.getByRole("button", { name: /^Gift note/ }).click();
  const note = page.getByLabel(/^Gift note/);
  await note.fill("Happy birthday, Sam!");
  await buyNow(page).click();
  const dialog = page.getByRole("dialog", { name: "Where should it go?" });
  await expect(dialog).toBeVisible();
  await expect(dialog.getByRole("radio", { name: "Sam's address" })).toBeChecked();
  await expect(dialog.getByText("We'll save this as Sam's address when you buy")).toBeVisible();
  expect(await ordersOf(roundId)).toEqual([]);

  // Ship here comes back to the page with the address on the row and the note as it was (AC-6c).
  await fillAddress(dialog, { first: "Sam", last: "Rivera", street: "500 Congress Ave", city: "Austin", state: "TX", zip: "78701" });
  await dialog.getByRole("button", { name: "Ship here" }).click();
  await expect(dialog).toHaveCount(0);
  await expect(shipsTo(page)).toHaveAccessibleName(/Sam · Austin, TX/);
  await expect(note).toHaveValue("Happy birthday, Sam!");

  await buyNow(page).click();
  await expect(page.getByRole("status").filter({ hasText: "Ordered" })).toBeVisible();

  // Ordered to Sam, as Sam's own address, with the note; and the address is now Sam's.
  expect(await ordersOf(roundId)).toEqual([
    { funding_mode: "connect", ship_to: "recipient", address_source: "own", ship_city: "Austin", ship_state: "TX", gift_message: "Happy birthday, Sam!" },
  ]);
  const [person] = await rest<{ address_line1: string; city: string; state: string; recipient_first_name: string }[]>(
    `people?select=address_line1,city,state,recipient_first_name&id=eq.${personId}`,
    { profile: "public" },
  );
  expect(person).toEqual({ address_line1: "500 Congress Ave", city: "Austin", state: "TX", recipient_first_name: "Sam" });
});

test("a wallet buyer with no address in Settings sends it to themselves, and it's saved to Settings (AC-6d)", async ({ page }) => {
  const { b, personId, roundId, ideaId } = await samWithNoAddress({ wallet: true });
  await signIn(page, b.creds);
  await page.goto(`/rounds/${roundId}/buy?ideas=${ideaId}`);

  await shipsTo(page).click();
  const dialog = page.getByRole("dialog", { name: "Where should it go?" });
  await dialog.getByRole("radio", { name: "My address" }).check();
  await expect(dialog.getByText("We'll save this as your address in Settings when you buy")).toBeVisible();
  await fillAddress(dialog, { first: "Pat", last: "Buyer", street: "1600 Champa St", city: "Denver", state: "CO", zip: "80202" });
  await dialog.getByRole("button", { name: "Ship here" }).click();
  await expect(shipsTo(page)).toHaveAccessibleName(/You · Denver, CO/);

  await expect(buyNow(page)).toHaveAccessibleName("Buy now · about $30");
  await buyNow(page).click();
  await expect(page.getByRole("status").filter({ hasText: "Ordered" })).toBeVisible();

  expect(await ordersOf(roundId)).toEqual([expect.objectContaining({ funding_mode: "zinc_wallet", ship_to: "buyer", ship_city: "Denver", ship_state: "CO" })]);
  expect(await rest(`account_addresses?select=address_line1,city,state,share_for_gifts&user_id=eq.${b.id}`, { profile: "public" })).toEqual([
    { address_line1: "1600 Champa St", city: "Denver", state: "CO", share_for_gifts: false },
  ]);
  // Sam's own address is left as it was: none.
  const [person] = await rest<{ city: string | null }[]>(`people?select=city&id=eq.${personId}`, { profile: "public" });
  expect(person.city).toBeNull();
});

// ─── layout and pictures ─────────────────────────────────────────────────────

/** Light and dark pictures of the page as it is, for the ticket: the whole page, or what's on the screen. */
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

test("the buy screen's Add row and its dialog fit, light and dark", { tag: "@layout" }, async ({ page }) => {
  const { b, roundId, ideaId } = await samWithNoAddress();
  await signIn(page, b.creds);
  await page.goto(`/rounds/${roundId}/buy?ideas=${ideaId}`);
  await expect(shipsTo(page)).toHaveAccessibleName(/Add Sam's address/);
  expect(await phoneLayoutProblems(page)).toEqual([]);
  await pictures(page, "1-buy-no-address");

  await shipsTo(page).click();
  const dialog = page.getByRole("dialog", { name: "Where should it go?" });
  await expect(dialog.getByLabel("Street address")).toBeVisible();
  expect(await phoneLayoutProblems(page)).toEqual([]);
  // The screen, not the whole page: the page under the dialog would show below it.
  await pictures(page, "2-dialog-sams-address", false);

  await dialog.getByRole("radio", { name: "My address" }).check();
  await expect(dialog.getByText("We'll save this as your address in Settings when you buy")).toBeVisible();
  expect(await phoneLayoutProblems(page)).toEqual([]);
  // Ticking the radio scrolls the dialog down; back to its top, so the choice shows above its form.
  await dialog.evaluate((d) => d.scrollTo(0, 0));
  await pictures(page, "3-dialog-my-address", false);
});
