import { mkdirSync } from "node:fs";
import path from "node:path";
import { expect, test, type Locator, type Page } from "@playwright/test";

// ALL-213, ALL-214 and ALL-215 on production: a round makes ideas for a person with no address,
// the round buy screen and the Buy sheet ask for the address in place, and each re-prices the tax
// for the state it ships to (Oregon 0%, New York 8.54% + the 1-point buffer). Never taps Buy now.
// It needs a round, so it runs in steps with the account's paid features on (design/operations.md
// > Production test account, "Until launch"), driven by hand:
//   LIVE_STEP=setup   adds the made-up person (no address, Christmas on by default) and one interest
//   (then force the tick and wait for the round to reach awaiting_approval)
//   LIVE_STEP=check LIVE_PERSON_ID=… LIVE_ROUND_ID=… LIVE_IDEA_ID=…   the round buy screen, then deletes the person
//   LIVE_STEP=sheet   adds the person again with one saved gift, checks its Buy sheet, then deletes the person
//   LIVE_STEP=cleanup LIVE_PERSON_ID=…   deletes the person if a step stopped before its own cleanup
// Each with LIVE_CHECK_PAID=1 pnpm live-check e2e-live/all-213-215-address-tax.spec.ts. Deleting the
// person skips its round (skip_open_rounds); the Buy sheet's Buy is one counted 1¢ Zinc check.
test.skip(process.env.LIVE_CHECK_PAID !== "1", "needs a round on production: set LIVE_CHECK_PAID=1 to run it");

const STEP = process.env.LIVE_STEP;
const SHOTS = process.env.LIVE_SHOTS ?? path.resolve("test-results", "live", "all-213-215");
const NAME = "Riley Livecheck";
// A real Amazon product the round suggested, saved by hand so the Buy sheet has something to price.
const GIFT = { url: "https://www.amazon.com/dp/B06XXRBFJH", name: "Tippet spools", price: "44.99" };

type Address = { first: string; last: string; street: string; city: string; state: string; zip: string };
const OREGON: Address = { first: "Riley", last: "Livecheck", street: "100 Main St", city: "Portland", state: "OR", zip: "97204" };
const NEW_YORK: Address = { first: "Riley", last: "Livecheck", street: "100 Main St", city: "Albany", state: "NY", zip: "12207" };

const shipsTo = (page: Page) => page.getByRole("button", { name: /^Ships to/ });
const shipDialog = (page: Page) => page.getByRole("dialog", { name: "Where should it go?" });
const costs = (page: Page) => page.getByRole("list", { name: "What it costs" });
const total = (page: Page) => costs(page).locator("li").filter({ hasText: /^Total/ });
const buyNow = (page: Page) => page.getByRole("button", { name: /^Buy (now|anyway) · \$/ });
const cents = (text: string) => Math.round(Number(text.replace(/,/g, "")) * 100);
const totalCents = async (page: Page) => cents((await total(page).textContent())!.match(/\$([\d,]+\.\d\d)/)![1]);
const goodsCents = async (page: Page) =>
  cents((await costs(page).locator("li").filter({ hasText: /^Price, shipping and tax/ }).textContent())!.match(/\$([\d,]+\.\d\d)/)![1]);

async function fillAddress(form: Locator, a: Address) {
  await form.getByLabel("First name").fill(a.first);
  await form.getByLabel("Last name").fill(a.last);
  await form.getByLabel("Street address").fill(a.street);
  await form.getByLabel("City").fill(a.city);
  await form.getByLabel("State").selectOption(a.state);
  await form.getByLabel("ZIP code").fill(a.zip);
}

async function shot(page: Page, name: string) {
  mkdirSync(SHOTS, { recursive: true });
  await page.screenshot({ path: path.join(SHOTS, `${name}.png`), fullPage: true });
}

async function figures(page: Page, label: string) {
  const f = { label, goods: await goodsCents(page), total: await totalCents(page), costs: (await costs(page).innerText()).replace(/\s+/g, " ") };
  console.log(JSON.stringify(f));
  return f;
}

/** Types an address for Riley in the open dialog and ships there. */
async function typeForRiley(page: Page, a: Address) {
  const dialog = shipDialog(page);
  await dialog.getByRole("radio", { name: `${NAME}'s address` }).check();
  await fillAddress(dialog, a);
  await dialog.getByRole("button", { name: "Ship here" }).click();
  await expect(dialog).toHaveCount(0);
  await expect(shipsTo(page)).toHaveAccessibleName(new RegExp(`${NAME} · ${a.city}, ${a.state}`));
}

async function deletePerson(page: Page, personId: string) {
  await page.goto(`/people/${personId}`);
  const del = page.getByRole("button", { name: `Delete ${NAME}` });
  // Wait for the page to draw: a bare count() can run before the button exists.
  const there = await del
    .waitFor({ timeout: 15_000 })
    .then(() => true)
    .catch(() => false);
  if (!there) throw new Error(`cleanup: no Delete button for ${personId}; check whether the person is still there`);
  await del.click();
  await page.getByRole("dialog").getByRole("button", { name: "Delete", exact: true }).click();
  await expect(page).toHaveURL(/\/give$/);
  console.log("cleanup: person deleted");
}

test.beforeEach(() => {
  test.skip(test.info().project.name !== "android", "phone only");
});

/** Adds the made-up person (no address; Christmas is on for everyone) and returns their id. */
async function addPerson(page: Page): Promise<string> {
  await page.goto("/people/new");
  await expect(page.getByRole("button", { name: "Add someone" })).toBeEnabled();
  await page.getByLabel("Name").fill(NAME);
  await page.getByLabel("Who are they to you?").selectOption({ label: "Friend" });
  await page.getByRole("button", { name: `Add ${NAME}` }).click();
  await expect(page).toHaveURL(/\/give$/);
  await page.getByRole("link", { name: NAME, exact: true }).click();
  await expect(page).toHaveURL(/\/people\/[0-9a-f-]{36}$/);
  const personId = page.url().split("/").pop()!;
  console.log(JSON.stringify({ personId }));
  return personId;
}

test("setup: a made-up person with no address and one interest", async ({ page }) => {
  test.skip(STEP !== "setup", "LIVE_STEP=setup");
  const personId = await addPerson(page);
  try {
    await page.goto(`/people/${personId}/know`);
    await page.getByRole("link", { name: "Interests: Nothing yet" }).click();
    const box = page.getByRole("textbox", { name: "Add an interest" });
    await box.fill("fly fishing");
    await box.press("Enter");
    await expect(page.getByRole("region", { name: "Interests" }).getByText("fly fishing")).toBeVisible();
  } catch (err) {
    // Setup failed half-way: don't leave the person behind.
    await deletePerson(page, personId);
    throw err;
  }
});

test("check: the round buy screen asks for the address and re-prices it (ALL-213, ALL-214)", async ({ page }) => {
  test.skip(STEP !== "check", "LIVE_STEP=check");
  test.setTimeout(240_000);
  const personId = process.env.LIVE_PERSON_ID!;
  const roundId = process.env.LIVE_ROUND_ID!;
  const ideaId = process.env.LIVE_IDEA_ID!;
  try {
    // ── a. The round buy screen (ALL-213, ALL-214) ──
    await page.goto(`/rounds/${roundId}/buy?ideas=${ideaId}`);
    await expect(shipsTo(page)).toHaveAccessibleName(new RegExp(`Add ${NAME}'s address`));
    const flat = await figures(page, "round:flat");
    await shot(page, "1-round-buy-add-address");

    await shipsTo(page).click();
    const dialog = shipDialog(page);
    await expect(dialog).toBeVisible();
    await expect(dialog.getByRole("radio", { name: `${NAME}'s address` })).toBeChecked();
    await expect(dialog.getByRole("radio", { name: "Another address" })).not.toBeChecked();
    await expect(dialog.getByLabel("Street address")).toBeVisible();
    await page.screenshot({ path: path.join(SHOTS, "2-round-dialog.png") });

    await typeForRiley(page, OREGON);
    await expect.poll(() => totalCents(page)).not.toBe(flat.total);
    await expect(buyNow(page)).toBeEnabled();
    const or = await figures(page, "round:OR");
    await shot(page, "3-round-buy-oregon");

    await shipsTo(page).click();
    await typeForRiley(page, NEW_YORK);
    await expect.poll(() => totalCents(page)).not.toBe(or.total);
    await expect(buyNow(page)).toBeEnabled();
    const ny = await figures(page, "round:NY");
    await shot(page, "4-round-buy-new-york");
    expect(ny.total).toBeGreaterThan(or.total);

  } finally {
    await deletePerson(page, personId);
  }
});

test("sheet: the Buy sheet's Ships to row asks for the address and re-quotes (ALL-215)", async ({ page }) => {
  test.skip(STEP !== "sheet", "LIVE_STEP=sheet");
  test.setTimeout(240_000);
  const personId = await addPerson(page);
  try {
    // ── b. The Buy sheet on a saved gift (ALL-215): a direct buy, no round needed ──
    await page.goto(`/people/${personId}/saved-gifts`);
    await page.getByLabel("Link").fill(GIFT.url);
    await page.getByLabel("Gift", { exact: true }).fill(GIFT.name);
    await page.getByLabel("Price").fill(GIFT.price);
    await page.getByRole("button", { name: "Save", exact: true }).click();
    const buy = page.getByRole("button", { name: `Buy ${GIFT.name}` });
    await expect(buy).toBeVisible({ timeout: 30_000 });
    console.log(JSON.stringify({ sheetFor: await buy.getAttribute("aria-label") }));
    await buy.click();
    await expect(page.getByRole("heading", { name: `Buy this for ${NAME}?` })).toBeVisible({ timeout: 60_000 });
    // A tappable row, not a select.
    await expect(shipsTo(page)).toHaveAccessibleName(new RegExp(`Add ${NAME}'s address`));
    await expect(page.getByRole("combobox", { name: /Ships to/ })).toHaveCount(0);
    const sheetFlat = await figures(page, "sheet:flat");
    await shot(page, "5-sheet-add-address");

    await shipsTo(page).click();
    await expect(shipDialog(page).getByRole("radio", { name: "Another address" })).toHaveCount(0);
    await page.screenshot({ path: path.join(SHOTS, "6-sheet-dialog.png") });
    await typeForRiley(page, OREGON);
    await expect.poll(() => totalCents(page)).not.toBe(sheetFlat.total);
    await expect(buyNow(page)).toBeEnabled();
    const sheetOr = await figures(page, "sheet:OR");
    await shot(page, "7-sheet-oregon");

    // Buy now is disabled while the quote for the new ship-to is in flight.
    await shipsTo(page).click();
    const d2 = shipDialog(page);
    await d2.getByRole("radio", { name: `${NAME}'s address` }).check();
    await fillAddress(d2, NEW_YORK);
    await d2.getByRole("button", { name: "Ship here" }).click();
    const disabledSeen = await buyNow(page)
      .isDisabled()
      .catch(() => false);
    console.log(JSON.stringify({ buyDisabledRightAfterShipHere: disabledSeen }));
    await expect.poll(() => totalCents(page)).not.toBe(sheetOr.total);
    await expect(buyNow(page)).toBeEnabled();
    const sheetNy = await figures(page, "sheet:NY");
    await shot(page, "8-sheet-new-york");
    expect(sheetNy.total).toBeGreaterThan(sheetOr.total);
  } finally {
    await deletePerson(page, personId);
  }
});

test("cleanup: delete the made-up person", async ({ page }) => {
  test.skip(STEP !== "cleanup", "LIVE_STEP=cleanup");
  await deletePerson(page, process.env.LIVE_PERSON_ID!);
});
