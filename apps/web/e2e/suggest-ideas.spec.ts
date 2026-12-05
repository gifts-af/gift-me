import { chargeCents, type FeeInputs } from "@gifts-af/core";
import { expect, test } from "@playwright/test";
import { FAKE_GATEWAY_URL, FAKE_IDEAS } from "./fake-gateway";
import { createFreshUser } from "./fresh-user";
import { localSupabase } from "./local-supabase";
import { saveBudgets } from "./seed";
import { session, signIn } from "./sign-in";

// ALL-27: Suggest on a person's Gift ideas screen runs the real idea engine against the
// fake Gateway and the fake Zinc (global-setup.ts), so nothing spends money. Behaviour,
// so it runs on the iPhone only (T62). idea_engine_enabled ships 0: this turns it on, and
// global-setup.ts's teardown turns it off once every spec has finished.

const supabase = localSupabase();
const service = {
  apikey: supabase.serviceRoleKey,
  Authorization: `Bearer ${supabase.serviceRoleKey}`,
  "Content-Type": "application/json",
};

async function rest(path: string, init: RequestInit & { profile?: string; merge?: boolean } = {}) {
  const headers: Record<string, string> = { ...service, Prefer: `return=representation${init.merge ? ",resolution=merge-duplicates" : ""}` };
  if (init.profile) {
    headers["Accept-Profile"] = init.profile;
    headers["Content-Profile"] = init.profile;
  }
  const res = await fetch(`${supabase.url}/rest/v1/${path}`, { ...init, headers });
  if (!res.ok) throw new Error(`${init.method ?? "GET"} ${path}: ${res.status} ${await res.text()}`);
  return res.status === 204 ? [] : res.json();
}

/** A fresh buyer, paid or not, with one person who has one fact and a $100 budget. */
async function seed(paid: boolean, fact = "a new fly-tying vise") {
  const user = await createFreshUser();
  const userId = (await session(user)).user.id;
  await rest("accounts?on_conflict=user_id", {
    method: "POST",
    profile: "concierge",
    merge: true,
    body: JSON.stringify({ user_id: userId, paid_features: paid }),
  });
  const [person] = await rest("people", { method: "POST", body: JSON.stringify({ user_id: userId, name: "Ideas Ike", relationship: "father" }) });
  await rest("profile_facts", {
    method: "POST",
    profile: "concierge",
    body: JSON.stringify({ user_id: userId, person_id: person.id, category: "wants", value: fact, source: "note" }),
  });
  await saveBudgets(user, person.id, { any: 10000 });
  return { user, personId: person.id as string };
}

test.beforeAll(async () => {
  await rest("app_settings?key=eq.idea_engine_enabled", { method: "PATCH", profile: "concierge", body: JSON.stringify({ value: 1 }) });
});

/** As the app writes money: "$75" or "$75.50". */
const money = (cents: number) => (cents % 100 === 0 ? `$${cents / 100}` : `$${Math.floor(cents / 100)}.${String(cents % 100).padStart(2, "0")}`);

/** Today's card fees, from the settings the app reads them from. */
async function cardFees(): Promise<FeeInputs> {
  const keys = ["fee_part_ai_cents", "fee_part_running_cents", "zinc_fee_cents", "card_fee_bps", "card_fee_fixed_cents"];
  const rows = (await rest(`app_settings?select=key,value&key=in.(${keys.join(",")})`, { profile: "concierge" })) as { key: string; value: number }[];
  const v = (key: string) => Number(rows.find((r) => r.key === key)!.value);
  return {
    marginCents: v("fee_part_ai_cents") + v("fee_part_running_cents"),
    zincFeeCents: v("zinc_fee_cents"),
    cardFeeBps: v("card_fee_bps"),
    cardFeeFixedCents: v("card_fee_fixed_cents"),
  };
}

test("Suggest finds three checked ideas, and a second run finding the same products keeps one copy of each", async ({ page }) => {
  test.setTimeout(90_000);
  const { user, personId } = await seed(true);
  await signIn(page, user);
  await page.goto(`/people/${personId}`);
  const row = page.getByRole("link", { name: /^Gift ideas/ });
  await expect(row).toHaveText(/None/);
  await row.click();
  await expect(page).toHaveURL(new RegExp(`/people/${personId}/ideas$`));
  await expect(page.getByRole("note")).toContainText("cost real money");

  const suggest = page.getByRole("button", { name: "Suggest ideas for Ideas Ike" });
  const ideas = page.getByRole("list", { name: "Gift ideas" }).getByRole("listitem");
  await suggest.click();
  await expect(ideas).toHaveCount(3, { timeout: 60_000 });

  // The fake Zinc's prices, in the totals the engine saved, and the fake rank's reasons. Every
  // buyer pays by card (planning 72), so each estimate is the card charge on the saved goods total.
  const saved = (await rest(
    `gift_ideas?select=retailer_product_id,price_cents,goods_cents,est_total_cents&person_id=eq.${personId}&round_id=is.null`,
    { profile: "concierge" },
  )) as { retailer_product_id: string; price_cents: number; goods_cents: number; est_total_cents: number }[];
  expect(saved).toHaveLength(3);
  const fees = await cardFees();
  for (const idea of FAKE_IDEAS) {
    const s = saved.find((x) => x.retailer_product_id === idea.productId);
    expect(s?.price_cents).toBe(idea.priceCents);
    // No Zinc order fee in an idea's total any more: it's the goods alone.
    expect(s!.est_total_cents).toBe(s!.goods_cents);
    const item = page.locator(`li[data-retailer-product-id="${idea.productId}"]`);
    await expect(item).toContainText(idea.productTitle);
    await expect(item).toContainText(`${money(s!.price_cents)} · Amazon`);
    await expect(item).toContainText(`About ${money(chargeCents(s!.goods_cents, fees))} with shipping, tax and fee`);
    await expect(item).toContainText(idea.reason);
    // No occasion, so no arrival date.
    await expect(item).not.toContainText("Arrives by");
  }

  // ALL-128: Save copies an idea into the person's saved gifts, so the next run doesn't lose it.
  const vise = FAKE_IDEAS[0];
  const viseItem = page.locator(`li[data-retailer-product-id="${vise.productId}"]`);
  // A second tab opened before the save still offers Save.
  const otherTab = await page.context().newPage();
  await otherTab.goto(`/people/${personId}/ideas`);
  const otherSave = otherTab.getByRole("button", { name: `Save ${vise.productTitle}` });
  await expect(otherSave).toBeVisible();

  await viseItem.getByRole("button", { name: `Save ${vise.productTitle}` }).click();
  await expect(viseItem).toContainText("Saved");
  await expect(viseItem.getByRole("button", { name: /^Save / })).toHaveCount(0);

  // Saving again from the stale tab is "Saved", with no error and no second copy (checked below).
  await otherSave.click();
  await expect(otherTab.locator(`li[data-retailer-product-id="${vise.productId}"]`)).toContainText("Saved");
  await expect(otherTab.getByRole("main").getByRole("alert")).toHaveCount(0);
  await otherTab.close();

  // Again: earlier ideas stay (T119), but the fake finds the same three products, and each is kept once, the new copy first.
  await expect(suggest).toBeEnabled();
  await suggest.click();
  await expect(suggest).toBeDisabled();
  await expect(suggest).toBeEnabled({ timeout: 60_000 });
  // Scoped to the page's own content: Next's route announcer is an empty alert too.
  await expect(page.getByRole("main").getByRole("alert")).toHaveCount(0);
  await expect(ideas).toHaveCount(3);
  // The new run's copy of the same product still shows as saved; the others can still be saved.
  await expect(viseItem).toContainText("Saved");
  await expect(page.getByRole("button", { name: /^Save / })).toHaveCount(2);
  await page.goto(`/people/${personId}`);
  await expect(page.getByRole("link", { name: /^Gift ideas/ })).toHaveText(/3/);
  await page.goto(`/people/${personId}/saved-gifts`);
  const savedGifts = page.getByRole("region", { name: "Saved gifts" }).getByRole("listitem");
  await expect(savedGifts).toHaveCount(1);
  await expect(savedGifts).toContainText(vise.productTitle);
  // The same price on both screens.
  await expect(savedGifts).toContainText(`${money(vise.priceCents)} · Amazon`);
});

test("AC-1, AC-3: Suggest returns at once, the buyer can leave, and the ideas are there on return", async ({ page }) => {
  test.setTimeout(90_000);
  // The fake Gateway holds this person's AI calls until released, so the run is still going
  // while the buyer leaves.
  const fact = `a held-${Date.now()} fly reel`;
  const gateway = (what: "hold" | "release") => fetch(`${FAKE_GATEWAY_URL}/__${what}?match=${encodeURIComponent(fact)}`, { method: "POST" });
  await gateway("hold");
  try {
    const { user, personId } = await seed(true, fact);
    await signIn(page, user);
    await page.goto(`/people/${personId}/ideas`);
    const suggest = page.getByRole("button", { name: "Suggest ideas for Ideas Ike" });
    await suggest.click();
    await expect(page.getByRole("status")).toContainText("Finding ideas for Ideas Ike");
    await expect(suggest).toBeDisabled();
    await page.screenshot({ path: test.info().outputPath("finding-ideas.png"), fullPage: true });

    // Leaving works straight away, with the run still going.
    await page.getByRole("link", { name: "Ideas Ike" }).click();
    await expect(page).toHaveURL(new RegExp(`/people/${personId}$`));
    const row = page.getByRole("link", { name: /^Gift ideas/ });
    await expect(row).toHaveText(/Finding…/);
    await page.screenshot({ path: test.info().outputPath("person-finding.png"), fullPage: true });
    // Coming back while it runs still says so.
    await row.click();
    await expect(page.getByRole("status")).toContainText("Finding ideas for Ideas Ike");

    await gateway("release");
    // The screen checks back on its own and shows the ideas once the run ends.
    await expect(page.getByRole("list", { name: "Gift ideas" }).getByRole("listitem")).toHaveCount(3, { timeout: 60_000 });
    await expect(page.getByRole("status")).toHaveCount(0);
    await expect(suggest).toBeEnabled();
    await expect(page.getByRole("main").getByRole("alert")).toHaveCount(0);
    await page.screenshot({ path: test.info().outputPath("ideas-back.png"), fullPage: true });
  } finally {
    await gateway("release");
  }
});

test("without paid features there's no button, only the line saying why", async ({ page }) => {
  const { user, personId } = await seed(false);
  await signIn(page, user);
  await page.goto(`/people/${personId}/ideas`);
  await expect(page.getByText("Gift ideas aren't available on your account yet.")).toBeVisible();
  await expect(page.getByRole("button", { name: /Suggest ideas/ })).toHaveCount(0);
});
