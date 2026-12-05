import { expect, test, type Page } from "@playwright/test";
import { holdConnectOn } from "./connect-switch";
import { createFreshUser } from "./fresh-user";
import { phoneLayoutProblems } from "./phone-layout";
import { cardBuyer, dayFromNow, personFor, rest, seedFailedOrder, seedOrder, seedRound, type Buyer } from "./rounds";
import { signIn } from "./sign-in";

// ALL-167: the gifts in progress on Home and a person's page, against the local Supabase. Rounds are
// written as the engine and Zinc would leave them (rounds.ts). Every status line, and who can see
// what, is covered lower down; this is the one journey, plus the layout check (T62).

// A held gift's row says what the buyer can do only while ordering could go ahead, which needs
// paying by card on; card-payments.spec.ts turns it off for one test.
let release: (() => void) | null = null;
test.beforeEach(async ({}, info) => {
  info.setTimeout(120_000);
  release = await holdConnectOn();
});
test.afterEach(() => {
  release?.();
  release = null;
});

const IDEAS = ["Cozy throw blanket", "Lavender candle set", "Reading lamp"].map((title) => ({ title, totalCents: 4218 }));

/** Jenn choosing among three ideas, Uncle Bob with a failed order, Mom's gift shipped, and one still looking. */
async function seedAll(b: Buyer) {
  const jenn = await personFor(b.id, "Jenn");
  const choosing = await seedRound(b.id, jenn, { shipByIn: 20, ideas: IDEAS });
  const bob = await personFor(b.id, "Uncle Bartholomew of the Very Long Name, Esq.");
  const failed = await seedRound(b.id, bob, { shipByIn: 30, ideas: IDEAS });
  await seedFailedOrder(b.id, failed.roundId, failed.ideaIds[0], "price_up");
  const mom = await personFor(b.id, "Mom");
  const shipped = await seedRound(b.id, mom, { shipByIn: 1, ideas: IDEAS });
  await seedOrder(b.id, shipped.roundId, shipped.ideaIds[0], { status: "shipped", placed_at: new Date().toISOString(), est_delivery_date: dayFromNow(4) });
  await rest(`gift_rounds?id=eq.${shipped.roundId}`, { method: "PATCH", body: { status: "ordered" } });
  return { jenn, choosing, shipped };
}

// The person's page: their rows in a region. Give: one summary row. /gifts: the rows in the page's list.
const section = (page: Page) => page.getByRole("region", { name: "Gifts in progress" });
const summaryRow = (page: Page) => page.getByRole("link", { name: /^Gifts in progress/ });
const giftRows = (page: Page) => page.getByRole("main").getByRole("listitem").getByRole("link");

test("Give sums up the gifts in progress, the gifts page lists them and each opens its round; the person's page has theirs", async ({ page }) => {
  const b = await cardBuyer(await createFreshUser());
  await signIn(page, b.creds);
  await page.goto("/give");
  await expect(page.getByRole("link", { name: "Add someone you buy for" })).toBeVisible();
  await expect(summaryRow(page)).toHaveCount(0);

  const { jenn, choosing, shipped } = await seedAll(b);
  await page.reload();
  // One row: Jenn's choice and Bob's fix need the buyer, Mom's shipped gift doesn't.
  const summary = summaryRow(page);
  await expect(summary).toHaveText([/^Gifts in progress\s*3 · 2 need you$/]);
  await expect(summary).toHaveAttribute("href", "/gifts");
  // Above the people.
  const gifts = (await summary.boundingBox())!;
  const people = (await page.getByRole("heading", { level: 1, name: "People" }).boundingBox())!;
  expect(gifts.y + gifts.height).toBeLessThanOrEqual(people.y);

  await summary.click();
  await expect(page).toHaveURL(/\/gifts$/);
  await expect(page.getByRole("heading", { level: 1, name: "Gifts in progress" })).toBeVisible();
  const rows = giftRows(page);
  await expect(rows).toHaveText([
    /^Jenn · Birthday ?3 ideas ready · Choose by \w{3}, \w{3} \d{1,2}$/,
    /^Uncle Bartholomew.* · Birthday ?Needs a fix · Choose by \w{3}, \w{3} \d{1,2}$/,
    /^Mom · Birthday ?Shipped · due \w{3}, \w{3} \d{1,2}$/,
  ]);
  await expect(rows.nth(2)).toHaveAttribute("href", `/rounds/${shipped.roundId}`);

  await rows.first().click();
  await expect(page).toHaveURL(new RegExp(`/rounds/${choosing.roundId}$`));
  await expect(page.getByRole("heading", { level: 1, name: "Gift for Jenn" })).toBeVisible();

  await page.goto(`/people/${jenn.personId}`);
  const own = section(page).getByRole("link");
  await expect(own).toHaveText([/^Birthday gift ?3 ideas ready · Choose by/]);
  await own.click();
  await expect(page).toHaveURL(new RegExp(`/rounds/${choosing.roundId}$`));
});

test("a gift's plain link, signed out, signs in and comes back to it", async ({ page }) => {
  const b = await cardBuyer(await createFreshUser());
  const { roundId } = await seedRound(b.id, await personFor(b.id, "Jenn"), { ideas: IDEAS });
  const link = `/rounds/${roundId}`;
  await page.goto(link);
  await expect(page).toHaveURL((url) => url.pathname === "/auth/login" && url.searchParams.get("next") === link);
  // The form sends you on to `next` (smoke.spec.ts); here the session is set directly (T62).
  await signIn(page, b.creds);
  await page.goto(new URL(page.url()).searchParams.get("next")!);
  await expect(page.getByRole("heading", { level: 1, name: "Gift for Jenn" })).toBeVisible();
});

test("the gifts in progress fit Give, the gifts page and the person's page in light and dark", { tag: "@layout" }, async ({ page }) => {
  const b = await cardBuyer(await createFreshUser());
  const { jenn } = await seedAll(b);
  await signIn(page, b.creds);
  const problems: string[] = [];
  for (const scheme of ["light", "dark"] as const) {
    await page.emulateMedia({ colorScheme: scheme });
    for (const [path, rows, find] of [
      ["/give", 1, summaryRow],
      ["/gifts", 3, giftRows],
      [`/people/${jenn.personId}`, 1, (p: Page) => section(p).getByRole("link")],
    ] as const) {
      await page.goto(path);
      const links = find(page);
      await expect(links).toHaveCount(rows);
      for (const link of await links.all()) expect((await link.boundingBox())!.height).toBeGreaterThanOrEqual(44);
      problems.push(...(await phoneLayoutProblems(page)).map((p) => `${path} (${scheme}): ${p}`));
    }
  }
  expect(problems).toEqual([]);
});

const HELD: [name: string, o: { reason: string; noAddress?: boolean; refused?: "recipient" | "buyer" }, says: string, act: string | null][] = [
  ["Bob", { reason: "address", noAddress: true }, "Needs an address", "Add address"],
  ["Cy", { reason: "address" }, "Check the address", "Open the address"],
  ["Di", { reason: "address", refused: "recipient" }, "Needs an address", "Change address"],
  ["Ed", { reason: "address", refused: "buyer" }, "Nothing was charged", "Fix the address"],
];

test("a held gift's reason and its action fit the round page in light and dark", { tag: "@layout" }, async ({ page }) => {
  test.slow();
  const b = await cardBuyer(await createFreshUser());
  const rounds: string[] = [];
  for (const [name, o] of HELD) {
    const p = await personFor(b.id, name);
    if (o.noAddress) await rest(`people?id=eq.${p.personId}`, { method: "PATCH", profile: "public", body: { address_line1: null } });
    const { roundId, ideaIds } = await seedRound(b.id, p, { ideas: IDEAS });
    const order = { provider_order_id: null, total_cents: null, ship_to: o.refused ?? "recipient" };
    if (o.refused) await seedOrder(b.id, roundId, ideaIds[0], { ...order, status: "failed", failure_type: "invalid_shipping_address", resolved: true });
    await seedOrder(b.id, roundId, ideaIds[0], { ...order, status: "held", hold_reason: o.reason });
    await rest(`gift_rounds?id=eq.${roundId}`, { method: "PATCH", body: { status: "needs_attention", attention_reason: o.reason } });
    rounds.push(roundId);
  }
  await signIn(page, b.creds);
  const problems: string[] = [];
  for (const scheme of ["light", "dark"] as const) {
    await page.emulateMedia({ colorScheme: scheme });
    for (const [i, [name, , says, act]] of HELD.entries()) {
      await page.goto(`/rounds/${rounds[i]}`);
      const gifts = page.getByRole("region", { name: "Your gifts" });
      await expect(gifts).toContainText(says);
      await expect(gifts.getByRole("link")).toHaveText(act === null ? [] : [act]);
      problems.push(...(await phoneLayoutProblems(page)).map((p) => `${name} (${scheme}): ${p}`));
    }
  }
  expect(problems).toEqual([]);
});

test("a gift going to the buyer whose address the store rejected is fixed on its own page, which fits in light and dark", { tag: "@layout" }, async ({ page }, info) => {
  const b = await cardBuyer(await createFreshUser());
  const p = await personFor(b.id, "Flo");
  const { roundId, ideaIds } = await seedRound(b.id, p, { ideas: IDEAS });
  const order = { provider_order_id: null, total_cents: null, ship_to: "buyer" };
  const failed = await seedOrder(b.id, roundId, ideaIds[0], { ...order, status: "failed", failure_type: "invalid_shipping_address", resolved: true });
  await rest("order_addresses", {
    method: "POST",
    body: {
      order_id: failed,
      user_id: b.id,
      recipient_first_name: "Alex",
      recipient_last_name: "Morgan",
      address_line1: "88 Pine Avenue",
      address_line2: "Apt 3B",
      city: "Denver",
      state: "CO",
      zip: "80230",
      country: "US",
    },
  });
  await seedOrder(b.id, roundId, ideaIds[0], { ...order, status: "held", hold_reason: "address" });
  await rest(`gift_rounds?id=eq.${roundId}`, { method: "PATCH", body: { status: "needs_attention", attention_reason: "address" } });
  await signIn(page, b.creds);
  await page.goto(`/rounds/${roundId}`);
  await page.screenshot({ path: info.outputPath("round-row.png"), fullPage: true });
  await page.getByRole("link", { name: "Fix the address" }).click();
  await expect(page).toHaveURL(new RegExp(`/rounds/${roundId}/address$`));
  const problems: string[] = [];
  for (const scheme of ["light", "dark"] as const) {
    await page.emulateMedia({ colorScheme: scheme });
    await expect(page.getByRole("heading", { name: "Fix the address" })).toBeVisible();
    await expect(page.getByLabel("ZIP code")).toHaveValue("80230");
    await expect(page.getByRole("button", { name: "Order with this address" })).toBeVisible();
    await page.screenshot({ path: info.outputPath(`fix-page-${scheme}.png`), fullPage: true });
    problems.push(...(await phoneLayoutProblems(page)).map((x) => `${scheme}: ${x}`));
  }
  expect(problems).toEqual([]);
});
