import { mkdirSync } from "node:fs";
import path from "node:path";
import { expect, test, type Page } from "@playwright/test";
import { createFreshUser } from "./fresh-user";
import { phoneLayoutProblems } from "./phone-layout";
import { personFor, rest, seedOrder, seedRound } from "./rounds";
import { session, signIn, type Credentials } from "./sign-in";

// Settings > Paying for gifts > Payments against the local Supabase: a card buyer's charged and
// failed orders, the receipt, the empty list, and another account's order never showing. The
// words in every state are in payment-line.test.ts and payments-list.test.tsx, the read in
// card-payments-history-db.test.ts. Pictures go to e2e/screenshots/ALL-203, for the ticket.
test.skip(!!process.env.E2E_BASE_URL, "seeds orders with the service role on local Supabase");

const SHOTS = path.resolve(__dirname, "screenshots", "ALL-203");

/** A fresh account that pays by card, with no card saved (the list shows either way). */
async function cardBuyer(): Promise<{ creds: Credentials; id: string }> {
  const creds = await createFreshUser();
  const id = (await session(creds)).user.id;
  await rest("accounts?on_conflict=user_id", {
    method: "POST",
    upsert: true,
    body: { user_id: id, paid_features: true, funding_mode: "connect", buyer_phone: "5555550100" },
  });
  return { creds, id };
}

const CARD = { funding_mode: "connect", margin_cents: 50, fee_part_ai_cents: 30, fee_part_running_cents: 20, zinc_fee_cents: 100, card_fee_bps: 290, card_fee_fixed_cents: 30, max_charge_cents: 1500, payment_method_id: "pm_e2e" };

/** A card order for `name`'s gift, with `fields` on top. */
async function cardOrder(buyerId: string, name: string, title: string, fields: Record<string, unknown>) {
  const p = await personFor(buyerId, name);
  const r = await seedRound(buyerId, p, { ideas: [{ title, totalCents: 1100 }] });
  const id = await seedOrder(buyerId, r.roundId, r.ideaIds[0], { ...CARD, ...fields });
  return { id, roundId: r.roundId };
}

test("a card buyer sees their payments, opens a receipt, and never sees another account's", { tag: "@layout" }, async ({ page }) => {
  const [buyer, other] = [await cardBuyer(), await cardBuyer()];
  await cardOrder(other.id, "Secret", "Someone else's gift", { status: "placed", total_cents: 1100, final_charge_cents: 1333 });
  const failed = new Date(Date.now() - 2 * 86_400_000).toISOString();
  await cardOrder(buyer.id, "Jenn", "Cake tester", { status: "failed", failure_type: "failed", total_cents: null, created_at: failed });
  const charged = await cardOrder(buyer.id, "Jenn", "Cake tester", {
    status: "placed",
    placed_at: new Date().toISOString(),
    subtotal_cents: 1040,
    shipping_cents: 0,
    tax_cents: 60,
    total_cents: 1100,
    final_charge_cents: 1333,
    fee_cents: 233,
  });

  await signIn(page, buyer.creds);
  await page.goto("/settings/paying");
  const list = page.getByRole("region", { name: "Payments" });
  const rows = list.getByRole("link");
  await expect(rows).toHaveCount(2);
  await expect(rows.nth(0)).toContainText("Cake tester → Jenn");
  await expect(rows.nth(0)).toContainText("Charged · Ordered");
  await expect(rows.nth(0)).toContainText("$13.33");
  await expect(rows.nth(1)).toContainText("Not charged · Store couldn't buy");
  await expect(rows.nth(1)).toContainText("$0");
  await expect(page.getByText("Someone else's gift")).toHaveCount(0);
  await pictures(page, "1-payments");

  await rows.nth(0).click();
  await page.waitForURL(`**/settings/paying/${charged.id}`);
  await expect(page.getByRole("heading", { name: "Cake tester" })).toBeVisible();
  await expect(page.getByRole("list", { name: "What it cost" })).toContainText("Total charged$13.33");
  await expect(page.getByRole("link", { name: "See the gift" })).toHaveAttribute("href", `/rounds/${charged.roundId}`);
  await pictures(page, "2-receipt");
  await page.getByRole("button", { name: /What's in the/ }).click();
  await expect(page.getByRole("dialog")).toContainText("Ordering");
  await pictures(page, "3-receipt-fee");

  // Another account's receipt, by its id in the address: not found.
  const theirs = await rest<{ id: string }[]>(`orders?user_id=eq.${other.id}&select=id`);
  await page.goto(`/settings/paying/${theirs[0].id}`);
  await expect(page.getByText("Someone else's gift")).toHaveCount(0);
  await expect(page.getByText(/could not be found|not found/i).first()).toBeVisible();
});

test("with no card orders, Payments says so", { tag: "@layout" }, async ({ page }) => {
  const buyer = await cardBuyer();
  await signIn(page, buyer.creds);
  await page.goto("/settings/paying");
  await expect(page.getByText("No payments yet. Gifts you buy with your card show here.")).toBeVisible();
  await pictures(page, "4-payments-empty");
});

/** The page as it is now, light and dark, after checking it fits. Pictures only, for the ticket. */
async function pictures(page: Page, name: string) {
  if (!(await page.getByRole("dialog").count())) expect(await phoneLayoutProblems(page)).toEqual([]);
  mkdirSync(SHOTS, { recursive: true });
  const project = test.info().project.name;
  for (const scheme of ["light", "dark"] as const) {
    await page.evaluate((dark) => document.documentElement.classList.toggle("dark", dark), scheme === "dark");
    await page.waitForTimeout(400); // the colour transitions
    await page.screenshot({ path: path.join(SHOTS, `${project}-${name}-${scheme}.png`), fullPage: true });
  }
  await page.evaluate(() => document.documentElement.classList.remove("dark"));
}
