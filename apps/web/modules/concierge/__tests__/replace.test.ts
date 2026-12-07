// Replacing a failed gift and checking today's price (ALL-29 AC-14, AC-15, AC-15a, AC-12b,
// AC-19). Our own database is real (local Supabase, E5); only Zinc is faked, and the fake
// refuses an order whose max_price is below its product's price, as Zinc does. Every buyer pays
// by card (planning 72), so every total here is the whole card charge.
import { randomUUID } from "node:crypto";
import { createClient } from "@supabase/supabase-js";
import { Client } from "pg";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { chargeCents, goodsCapCents, taxCentsAt, type Database, type FeeInputs } from "@gifts-af/core";
import { storeName } from "@gifts-af/core/store-page/link";
import { LOCAL_DB, localStack } from "../../../test/local-db";
import type { RecordCost } from "../costs/record";
import { approveAndBuy } from "../purchase/approve";
import { quoteFailedOrder, replaceFailedOrder, type QuoteDeps } from "../purchase/replace";
import type { PurchaseDeps } from "../purchase/store";
import { connectKey } from "../zinc/orders";
import { FakeZinc } from "./fake-zinc";

const stack = await localStack({ api: true });
const dbUp = stack !== null;
const supabase = stack?.supabase ?? null;

/** The app's own Zinc key (T17) in these tests: lookups, and every order placed. */
const APP_KEY = "zn_app_lookup";
const SWITCHES = ["zinc_ordering_enabled", "connect_enabled"];

describe.skipIf(!dbUp)("replace a failed gift (real local database, fake Zinc)", () => {
  let pg: Client;
  const users: string[] = [];
  let zinc: FakeZinc;
  let switchesBefore: { key: string; value: string }[];
  /** The tax rate where these gifts ship: Ohio's state rate (every person and shared address here is in Ohio). */
  let ohioBps: number;
  let amazonShippingCents: number;
  /** Today's card fees, as the seeded settings have them. */
  let fees: FeeInputs;
  const advanceRound = vi.fn<(roundId: string) => Promise<unknown>>(async () => "advanced");
  const recordCost = vi.fn<RecordCost>(async () => {});
  let lookupCents: number;

  const setSwitch = (on: boolean, key = "zinc_ordering_enabled") => pg.query("update concierge.app_settings set value = $1 where key = $2", [on ? "1" : "0", key]);

  beforeAll(async () => {
    pg = new Client({ connectionString: LOCAL_DB });
    await pg.connect();
    switchesBefore = (await pg.query("select key, value from concierge.app_settings where key = any($1)", [SWITCHES])).rows;
    lookupCents = Number((await pg.query("select value from concierge.app_settings where key = 'zinc_lookup_cents'")).rows[0].value);
    // A buyer with no orders, so the rate is the state's, as for every fresh buyer below.
    ohioBps = (await pg.query("select rate_bps from concierge.tax_rate_bps(gen_random_uuid(), 'OH', '45402', null)")).rows[0].rate_bps;
    amazonShippingCents = Number((await pg.query("select value from concierge.app_settings where key = 'amazon_shipping_estimate_cents'")).rows[0].value);
    fees = await todaysFees();
  });
  afterAll(async () => {
    for (const { key, value } of switchesBefore) await pg.query("update concierge.app_settings set value = $1 where key = $2", [value, key]);
    if (users.length) await pg.query("delete from auth.users where id = any($1::uuid[])", [users]);
    await pg.end();
  });
  beforeEach(async () => {
    await setSwitch(true);
    // Card payments on (the database ships them off).
    await setSwitch(true, "connect_enabled");
    zinc = new FakeZinc((key) => key === APP_KEY);
    advanceRound.mockClear();
    recordCost.mockReset();
    recordCost.mockImplementation(async () => {});
  });

  const deps = (over: Partial<PurchaseDeps & QuoteDeps> = {}): PurchaseDeps & QuoteDeps => {
    const http = { base: "https://zinc.test", timeoutMs: 1000, fetch: zinc.fetch };
    return {
      db: createClient<Database>(supabase!.url, supabase!.serviceRoleKey, { auth: { persistSession: false } }),
      http,
      env: "test",
      now: new Date(),
      settings: { marginPct: 10 },
      advanceRound,
      sleep: async () => {},
      clock: () => 0,
      lookup: { http, key: APP_KEY },
      recordCost,
      connectKey: connectKey(APP_KEY),
      ...over,
    };
  };

  // ─── fixtures ─────────────────────────────────────────────────────────────

  /** A buyer with a saved card and a phone. */
  async function newUser(): Promise<string> {
    const userId = randomUUID();
    users.push(userId);
    await pg.query(
      `insert into auth.users (id, instance_id, aud, role, email, raw_user_meta_data, created_at, updated_at)
       values ($1, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', $2, '{}', now(), now())`,
      [userId, `replace-${userId}@example.com`],
    );
    await pg.query(
      `insert into concierge.accounts (user_id, paid_features, buyer_phone, funding_mode, stripe_customer_id, stripe_payment_method_id)
       values ($1, true, '5555550100', 'connect', $2, $3)`,
      [userId, `cus_test_${userId}`, `pm_test_1_${userId}`],
    );
    return userId;
  }

  async function todaysFees(): Promise<FeeInputs> {
    const rows = (
      await pg.query(
        "select key, value::int as v from concierge.app_settings where key in ('fee_part_ai_cents', 'fee_part_running_cents', 'zinc_fee_cents', 'card_fee_bps', 'card_fee_fixed_cents')",
      )
    ).rows as { key: string; v: number }[];
    const v = (k: string) => rows.find((r) => r.key === k)!.v;
    return { marginCents: v("fee_part_ai_cents") + v("fee_part_running_cents"), zincFeeCents: v("zinc_fee_cents"), cardFeeBps: v("card_fee_bps"), cardFeeFixedCents: v("card_fee_fixed_cents") };
  }

  type Round = { roundId: string; personId: string; ideaIds: string[]; productIds: string[] };
  /** One idea per item price in `prices`, saved as a new idea is: tax at the person's Ohio rate, its total the goods. */
  async function newRound(userId: string, o: { budget?: number | null; prices?: number[]; retailer?: "amazon" | "walmart" } = {}): Promise<Round> {
    const person = await pg.query(
      `insert into public.people (user_id, name, relationship, recipient_first_name, recipient_last_name, address_line1, city, state, zip, country)
       values ($1, 'Mary', 'friend', 'Mary', 'Allen', '12 Oak St', 'Dayton', 'OH', '45402', 'US') returning id`,
      [userId],
    );
    const occasion = await pg.query("insert into concierge.occasions (user_id, person_id, kind) values ($1, $2, 'christmas') returning id", [
      userId,
      person.rows[0].id,
    ]);
    const round = await pg.query(
      `insert into concierge.gift_rounds (user_id, person_id, occasion_id, occasion_year, occasion_date, ship_by_deadline, budget_cents, status, next_action_at, heads_up_on)
       values ($1, $2, $3, 2030, current_date + 37, current_date + 30, $4, 'awaiting_approval', now() + interval '1 day', current_date) returning id`,
      [userId, person.rows[0].id, occasion.rows[0].id, o.budget === undefined ? 10000 : o.budget],
    );
    const roundId = round.rows[0].id as string;
    const ideaIds: string[] = [];
    const productIds: string[] = [];
    for (const [i, price] of (o.prices ?? [4200]).entries()) {
      // A Walmart item id is a number (T124).
      const productId =
        o.retailer === "walmart" ? String(100_000_000 + Math.floor(Math.random() * 899_999_999)) : `B${randomUUID().replace(/-/g, "").slice(0, 9).toUpperCase()}`;
      const idea = await pg.query(
        `insert into concierge.gift_ideas (user_id, round_id, title, product_url, retailer, retailer_product_id, offer_id, price_cents,
                                           est_tax_cents, goods_cents, est_total_cents, handling_days_max, delivery_days_min, delivery_days_max, rank)
         values ($1, $2, 'Gift', 'https://shop.test/pending', $9, $3, $4, $5, $6, $7, $7, 2, 3, 5, $8) returning id`,
        [userId, roundId, productId, `off_${productId}`, price, taxCentsAt(price, ohioBps), totalAt(price), i + 1, o.retailer ?? "amazon"],
      );
      const id = idea.rows[0].id as string;
      await pg.query("update concierge.gift_ideas set product_url = $2 where id = $1", [id, urlOf(id)]);
      ideaIds.push(id);
      productIds.push(productId);
    }
    return { roundId, personId: person.rows[0].id, ideaIds, productIds };
  }
  const urlOf = (ideaId: string) => `https://shop.test/p/${ideaId}`;

  const orders = async (roundId: string) =>
    (
      await pg.query(
        `select o.id, o.idea_id, o.status, o.failure_type, o.resolved, o.max_price_cents, o.ship_to, o.address_source, o.gift_message
           from concierge.orders o where o.round_id = $1 order by o.created_at, o.id`,
        [roundId],
      )
    ).rows;
  const round = async (roundId: string) =>
    (await pg.query("select status::text as status, attention_reason, locked_until from concierge.gift_rounds where id = $1", [roundId])).rows[0];

  /**
   * What the page showed as "never charge more than", high enough to pass: the tests above the
   * card_needed ones are about re-buying, and that figure's own check is tested with them.
   */
  const PAGE_MAX = 1_000_000;
  const approve = (input: Parameters<typeof approveAndBuy>[0], d = deps()) => approveAndBuy({ shownMaxCents: PAGE_MAX, ...input }, d);
  const replace = (input: Parameters<typeof replaceFailedOrder>[0], d: Parameters<typeof replaceFailedOrder>[1] = deps()) => replaceFailedOrder({ shownMaxCents: PAGE_MAX, ...input }, d);

  /** Bought with approveAndBuy; Zinc turns the first POST of each failing idea down synchronously. */
  async function boughtAndFailed(userId: string, r: Round, failing: Record<number, string>, picks = [0]): Promise<string[]> {
    for (const [i, code] of Object.entries(failing)) zinc.plan.set(urlOf(r.ideaIds[Number(i)]), [{ status: 400, code }, "ok"]);
    const result = await approve({ userId, roundId: r.roundId, ideaIds: picks.map((i) => r.ideaIds[i]), giftMessage: "Love you" });
    expect(result.ok).toBe(true);
    return (await orders(r.roundId)).map((o) => o.id);
  }

  /** An item's goods at the Ohio rate, free shipping: what a new idea saves as its total (no order fee since planning 72). */
  const totalAt = (priceCents: number) => priceCents + taxCentsAt(priceCents, ohioBps);
  /** The whole card charge on `goods` at today's fees. */
  const charge = (goods: number) => chargeCents(goods, fees);
  const offerCalls = () => zinc.calls.filter((c) => c.startsWith("GET /products/"));

  // ─── a price rise (AC-14) ─────────────────────────────────────────────────

  it("a price_up re-buy places at the new price", async () => {
    const userId = await newUser();
    const r = await newRound(userId);
    const [failed] = await boughtAndFailed(userId, r, { 0: "max_price_exceeded" });
    expect((await orders(r.roundId))[0]).toMatchObject({ status: "failed", failure_type: "price_up" });
    // Today Zinc charges 5000, more than the first cap allowed.
    zinc.catalog.set(`amazon:${r.productIds[0]}`, { priceCents: 5000 });
    zinc.products.set(urlOf(r.ideaIds[0]), { priceCents: 5000 });
    zinc.calls = [];

    const quote = await quoteFailedOrder({ userId, roundId: r.roundId, orderId: failed }, deps());
    expect(quote).toEqual({ oldCents: charge(totalAt(4200)), newCents: charge(totalAt(5000)) });
    // Read-only: nothing was written.
    expect(await orders(r.roundId)).toHaveLength(1);

    const result = await replace(
      { userId, roundId: r.roundId, failedOrderId: failed, ideaId: r.ideaIds[0], shownTotalCents: charge(totalAt(5000)) },
      deps(),
    );
    expect(result).toEqual({ ok: true, status: "ordered", reason: null });
    const [old, fresh] = await orders(r.roundId);
    expect(old).toMatchObject({ id: failed, status: "failed", resolved: true });
    // Today's goods plus the 10% margin (the budget has room); the fake would fail any cap below 5000.
    const cap = Math.floor((totalAt(5000) * 110) / 100);
    // The new order keeps the gift note and ship-to.
    expect(fresh).toMatchObject({ idea_id: r.ideaIds[0], status: "placing", max_price_cents: cap, gift_message: "Love you", ship_to: "recipient" });
    expect(zinc.posts.at(-1)).toMatchObject({ ref: fresh.id, maxPrice: cap });
    expect(zinc.orders.get(fresh.id)?.status).toBe("processing");
    const idea = await pg.query("select est_total_cents from concierge.gift_ideas where id = $1", [r.ideaIds[0]]);
    expect(idea.rows[0].est_total_cents).toBe(totalAt(5000));
    // Two quotes: the check, and once more under the lease.
    expect(offerCalls()).toHaveLength(2);
  });

  it("a re-buy to another address saved on the person re-prices only their other open ideas, never the re-bought one", async () => {
    const userId = await newUser();
    const r = await newRound(userId, { prices: [4200, 4200] });
    const [failed] = await boughtAndFailed(userId, r, { 0: "max_price_exceeded" });
    zinc.catalog.set(`amazon:${r.productIds[0]}`, { priceCents: 5000 });
    zinc.products.set(urlOf(r.ideaIds[0]), { priceCents: 5000 });
    // New York: 8.54% plus the 1-point buffer.
    const nyBps = 954;
    const shown = charge(5000 + taxCentsAt(5000, nyBps));
    const address = { firstName: "Ann", lastName: "Lee", line1: "1 Main St", line2: "", city: "Albany", state: "NY", zip: "12207" };

    const result = await replace(
      { userId, roundId: r.roundId, failedOrderId: failed, ideaId: r.ideaIds[0], shownTotalCents: shown, shipTo: { kind: "other", address, saveToPerson: true } },
      deps(),
    );
    expect(result).toMatchObject({ ok: true });
    const fresh = (await orders(r.roundId)).at(-1)!;
    const ideas = async () =>
      (await pg.query("select id, status, est_tax_cents, est_total_cents from concierge.gift_ideas where round_id = $1 order by rank", [r.roundId])).rows;
    // The re-bought idea keeps the total the re-buy saved; the other, still on offer, moves to New York's rate.
    expect(await ideas()).toEqual([
      expect.objectContaining({ id: r.ideaIds[0], status: "selected", est_total_cents: 5000 + taxCentsAt(5000, nyBps) }),
      { id: r.ideaIds[1], status: "proposed", est_tax_cents: taxCentsAt(4200, nyBps), est_total_cents: 4200 + taxCentsAt(4200, nyBps) },
    ]);
    expect(fresh).toMatchObject({ idea_id: r.ideaIds[0], status: "placing" });
  });

  // Production order 4d03aee7 (2026-11-25): the lookup said free shipping, and the total was $23.49.
  it("a cheap Amazon re-buy counts shipping, so its cap covers it", async () => {
    const userId = await newUser();
    const r = await newRound(userId, { budget: 2400, prices: [1773] });
    const [failed] = await boughtAndFailed(userId, r, { 0: "max_price_exceeded" });
    // The estimate plus the margin, which can't cover the price with shipping.
    expect((await orders(r.roundId))[0].max_price_cents).toBe(Math.floor((totalAt(1773) * 110) / 100));
    zinc.catalog.set(`amazon:${r.productIds[0]}`, { priceCents: 1549 });
    zinc.products.set(urlOf(r.ideaIds[0]), { priceCents: 2349 });
    const today = totalAt(1549) + amazonShippingCents;
    expect(await quoteFailedOrder({ userId, roundId: r.roundId, orderId: failed }, deps())).toEqual({ oldCents: charge(totalAt(1773)), newCents: charge(today) });
    const input = { userId, roundId: r.roundId, failedOrderId: failed, ideaId: r.ideaIds[0], shownTotalCents: charge(today) };
    expect(await replace(input, deps())).toEqual({ ok: false, error: "needs_confirmation" });
    expect(await replace({ ...input, overBudgetConfirmed: true }, deps())).toEqual({ ok: true, status: "ordered", reason: null });
    // Confirmed over budget, the cap is its own whole charge: the goods as quoted, shipping included.
    expect((await orders(r.roundId))[1]).toMatchObject({ status: "placing", max_price_cents: today });
  });

  it("a cheap Walmart re-buy quoted free counts Walmart's shipping estimate too, so its cap covers it (T125)", async () => {
    const walmartShippingCents = Number(
      (await pg.query("select value from concierge.app_settings where key = 'walmart_shipping_estimate_cents'")).rows[0].value,
    );
    expect(walmartShippingCents).toBeGreaterThan(0);
    const userId = await newUser();
    const r = await newRound(userId, { budget: 2400, prices: [1773], retailer: "walmart" });
    const [failed] = await boughtAndFailed(userId, r, { 0: "max_price_exceeded" });
    // Walmart's offer says free shipping, under its $35 minimum.
    zinc.catalog.set(`walmart:${r.productIds[0]}`, { priceCents: 1549 });
    const today = totalAt(1549) + walmartShippingCents;
    expect(await quoteFailedOrder({ userId, roundId: r.roundId, orderId: failed }, deps())).toEqual({ oldCents: charge(totalAt(1773)), newCents: charge(today) });
    const input = { userId, roundId: r.roundId, failedOrderId: failed, ideaId: r.ideaIds[0], shownTotalCents: charge(today), overBudgetConfirmed: true };
    expect(await replace(input, deps())).toEqual({ ok: true, status: "ordered", reason: null });
    expect((await orders(r.roundId))[1]).toMatchObject({ status: "placing", max_price_cents: today });
  });

  it("Check today's price records one estimated price-check cost for the failed order and its buyer", async () => {
    const userId = await newUser();
    const r = await newRound(userId);
    const [failed] = await boughtAndFailed(userId, r, { 0: "max_price_exceeded" });
    zinc.catalog.set(`amazon:${r.productIds[0]}`, { priceCents: 5000 });
    await quoteFailedOrder({ userId, roundId: r.roundId, orderId: failed }, deps());
    expect(recordCost.mock.calls).toEqual([[{ userId, kind: "lookup_price_check", cents: lookupCents, estimated: true, orderId: failed }]]);
  });

  it("the re-check inside Buy records its own price-check cost, after the lease is let go", async () => {
    const userId = await newUser();
    const r = await newRound(userId);
    const [failed] = await boughtAndFailed(userId, r, { 0: "max_price_exceeded" });
    zinc.catalog.set(`amazon:${r.productIds[0]}`, { priceCents: 5000 });
    zinc.products.set(urlOf(r.ideaIds[0]), { priceCents: 5000 });
    let leaseDuringRecord: unknown = "unset";
    recordCost.mockImplementation(async () => {
      leaseDuringRecord = (await round(r.roundId)).locked_until;
    });
    const result = await replace(
      { userId, roundId: r.roundId, failedOrderId: failed, ideaId: r.ideaIds[0], shownTotalCents: charge(totalAt(5000)) },
      deps(),
    );
    expect(result).toMatchObject({ ok: true });
    expect(recordCost.mock.calls).toEqual([[{ userId, kind: "lookup_price_check", cents: lookupCents, estimated: true, orderId: failed }]]);
    expect(leaseDuringRecord).toBeNull();
  });

  it("a plain Error from the lookup is rethrown, and the call's cost is still recorded", async () => {
    const userId = await newUser();
    const r = await newRound(userId);
    const [failed] = await boughtAndFailed(userId, r, { 0: "max_price_exceeded" });
    const broken = {
      base: "https://zinc.test",
      timeoutMs: 1000,
      fetch: (async () => ({
        get status(): number {
          throw new Error("boom");
        },
      })) as unknown as typeof fetch,
    };
    await expect(quoteFailedOrder({ userId, roundId: r.roundId, orderId: failed }, deps({ lookup: { http: broken, key: APP_KEY } }))).rejects.toThrow("boom");
    expect(recordCost.mock.calls).toEqual([[{ userId, kind: "lookup_price_check", cents: lookupCents, estimated: true, orderId: failed }]]);
  });

  it("a recorder that throws synchronously can't change the quote either", async () => {
    const userId = await newUser();
    const r = await newRound(userId);
    const [failed] = await boughtAndFailed(userId, r, { 0: "max_price_exceeded" });
    zinc.catalog.set(`amazon:${r.productIds[0]}`, { priceCents: 5000 });
    recordCost.mockImplementationOnce((() => {
      throw new Error("sync");
    }) as RecordCost);
    expect(await quoteFailedOrder({ userId, roundId: r.roundId, orderId: failed }, deps())).toEqual({ oldCents: charge(totalAt(4200)), newCents: charge(totalAt(5000)) });
  });

  it("a Zinc error after the call still records the lookup, and the answer is unchanged", async () => {
    const userId = await newUser();
    const r = await newRound(userId);
    const [failed] = await boughtAndFailed(userId, r, { 0: "max_price_exceeded" });
    const http = { base: "https://zinc.test", timeoutMs: 1000, fetch: zinc.fetch };
    const refused = deps({ lookup: { http, key: "zn_not_known" } });
    expect(await quoteFailedOrder({ userId, roundId: r.roundId, orderId: failed }, refused)).toBe("unavailable");
    expect(recordCost.mock.calls).toEqual([[{ userId, kind: "lookup_price_check", cents: lookupCents, estimated: true, orderId: failed }]]);
  });

  it("a price check with no live price to look up makes no call and records nothing", async () => {
    const userId = await newUser();
    const r = await newRound(userId);
    const [failed] = await boughtAndFailed(userId, r, { 0: "max_price_exceeded" });
    await pg.query("update concierge.gift_ideas set retailer_product_id = null where id = $1", [r.ideaIds[0]]);
    expect(await quoteFailedOrder({ userId, roundId: r.roundId, orderId: failed }, deps())).toBe("unavailable");
    expect(recordCost).not.toHaveBeenCalled();
  });

  it("a recorder that fails can't change the quote", async () => {
    const userId = await newUser();
    const r = await newRound(userId);
    const [failed] = await boughtAndFailed(userId, r, { 0: "max_price_exceeded" });
    zinc.catalog.set(`amazon:${r.productIds[0]}`, { priceCents: 5000 });
    recordCost.mockRejectedValueOnce(new Error("down"));
    expect(await quoteFailedOrder({ userId, roundId: r.roundId, orderId: failed }, deps())).toEqual({ oldCents: charge(totalAt(4200)), newCents: charge(totalAt(5000)) });
  });

  it("the re-buy is refused when the price rose again since the page loaded", async () => {
    const userId = await newUser();
    const r = await newRound(userId);
    const [failed] = await boughtAndFailed(userId, r, { 0: "max_price_exceeded" });
    zinc.catalog.set(`amazon:${r.productIds[0]}`, { priceCents: 5000 });
    zinc.calls = [];
    zinc.posts = [];
    const quote = await quoteFailedOrder({ userId, roundId: r.roundId, orderId: failed }, deps());
    expect(quote).toEqual({ oldCents: charge(totalAt(4200)), newCents: charge(totalAt(5000)) });

    zinc.catalog.set(`amazon:${r.productIds[0]}`, { priceCents: 5600 });
    recordCost.mockClear();
    expect(
      await replace({ userId, roundId: r.roundId, failedOrderId: failed, ideaId: r.ideaIds[0], shownTotalCents: charge(totalAt(5000)) }, deps()),
    ).toEqual({ ok: false, error: "price_changed" });
    expect(offerCalls()).toHaveLength(2);
    // The re-check inside Buy was a paid call, so it's recorded though the Buy was refused.
    expect(recordCost.mock.calls).toEqual([[{ userId, kind: "lookup_price_check", cents: lookupCents, estimated: true, orderId: failed }]]);
    expect(zinc.posts).toEqual([]);
    expect(await orders(r.roundId)).toEqual([expect.objectContaining({ id: failed, status: "failed", resolved: false })]);
    expect((await round(r.roundId)).locked_until).toBeNull();
  });

  it("a second price rise on the same gift is offered no re-buy", async () => {
    const userId = await newUser();
    const r = await newRound(userId);
    // Zinc turns down the first order and the re-buy alike.
    zinc.plan.set(urlOf(r.ideaIds[0]), [{ status: 400, code: "max_price_exceeded" }]);
    await approve({ userId, roundId: r.roundId, ideaIds: r.ideaIds }, deps());
    const [failed] = (await orders(r.roundId)).map((o) => o.id);
    zinc.catalog.set(`amazon:${r.productIds[0]}`, { priceCents: 5000 });
    expect(
      await replace({ userId, roundId: r.roundId, failedOrderId: failed, ideaId: r.ideaIds[0], shownTotalCents: charge(totalAt(5000)) }, deps()),
    ).toMatchObject({ ok: true, status: "failed", reason: "price_up" });
    const second = (await orders(r.roundId))[1];
    expect(second).toMatchObject({ status: "failed", failure_type: "price_up", resolved: false });
    zinc.calls = [];

    expect(await quoteFailedOrder({ userId, roundId: r.roundId, orderId: second.id }, deps())).toBe("once");
    expect(
      await replace({ userId, roundId: r.roundId, failedOrderId: second.id, ideaId: r.ideaIds[0], shownTotalCents: charge(totalAt(5000)) }, deps()),
    ).toEqual({ ok: false, error: "once" });
    // With no total shown it's still "once" (see all ideas), not "check again".
    expect(await replace({ userId, roundId: r.roundId, failedOrderId: second.id, ideaId: r.ideaIds[0] }, deps())).toEqual({ ok: false, error: "once" });
    expect(zinc.calls).toEqual([]);
    expect(await orders(r.roundId)).toHaveLength(2);
  });

  it("a quote for a failure already fixed (a stale tab) is not_current and looks nothing up", async () => {
    const userId = await newUser();
    const r = await newRound(userId);
    const [failed] = await boughtAndFailed(userId, r, { 0: "max_price_exceeded" });
    await pg.query("update concierge.orders set resolved = true where id = $1", [failed]);
    zinc.calls = [];
    expect(await quoteFailedOrder({ userId, roundId: r.roundId, orderId: failed }, deps())).toBe("not_current");
    expect(zinc.calls).toEqual([]);
  });

  it("a quote on a round that's closed, past its ship-by day or no longer needing attention is not_open and looks nothing up", async () => {
    const userId = await newUser();
    const r = await newRound(userId);
    const [failed] = await boughtAndFailed(userId, r, { 0: "max_price_exceeded" });
    expect(await round(r.roundId)).toMatchObject({ status: "needs_attention" });
    const quote = () => quoteFailedOrder({ userId, roundId: r.roundId, orderId: failed }, deps());
    zinc.calls = [];

    await pg.query("update concierge.gift_rounds set closed_at = now() where id = $1", [r.roundId]);
    expect(await quote()).toBe("not_open");
    await pg.query("update concierge.gift_rounds set closed_at = null, ship_by_deadline = current_date where id = $1", [r.roundId]);
    expect(await quote()).toBe("not_open");
    await pg.query("update concierge.gift_rounds set ship_by_deadline = current_date + 30, status = 'awaiting_approval' where id = $1", [r.roundId]);
    expect(await quote()).toBe("not_open");
    expect(zinc.calls).toEqual([]);
  });

  it("with zinc_ordering_enabled off, a quote is zinc_off and looks nothing up", async () => {
    const userId = await newUser();
    const r = await newRound(userId);
    const [failed] = await boughtAndFailed(userId, r, { 0: "max_price_exceeded" });
    zinc.calls = [];
    await setSwitch(false);
    expect(await quoteFailedOrder({ userId, roundId: r.roundId, orderId: failed }, deps())).toBe("zinc_off");
    expect(zinc.calls).toEqual([]);
  });

  it("a gift with no live price can't be re-quoted", async () => {
    const userId = await newUser();
    const r = await newRound(userId);
    const [failed] = await boughtAndFailed(userId, r, { 0: "max_price_exceeded" });
    await pg.query("update concierge.gift_ideas set retailer_product_id = null where id = $1", [r.ideaIds[0]]);
    zinc.calls = [];
    expect(await quoteFailedOrder({ userId, roundId: r.roundId, orderId: failed }, deps())).toBe("unavailable");
    expect(zinc.calls).toEqual([]);
  });

  // ─── a price rise on a list gift ──────────────────────────────────────────

  /** Makes the round's idea a list gift as the idea run saves one: the store's display name, the list's link, and Zinc's id. */
  async function asListGift(userId: string, r: Round, g: { url: string; productId: string | null; offerId?: string }): Promise<void> {
    const owner = await newUser();
    const list = await pg.query("insert into lists.lists (owner_id, title) values ($1, 'Birthday') returning id, share_token", [owner]);
    const item = await pg.query(
      "insert into lists.list_items (list_id, position, name, price_cents, product_url) values ($1, 0, 'Gift', 4000, $2) returning id",
      [list.rows[0].id, g.url],
    );
    await pg.query("insert into lists.person_links (person_id, buyer_id, list_id, share_token) values ($1, $2, $3, $4)", [
      r.personId,
      userId,
      list.rows[0].id,
      list.rows[0].share_token,
    ]);
    await pg.query(
      `update concierge.gift_ideas set source = 'list', list_item_id = $2, product_url = $3, retailer = $4,
              retailer_product_id = $5, offer_id = $6 where id = $1`,
      [r.ideaIds[0], item.rows[0].id, g.url, storeName(g.url), g.productId, g.offerId ?? null],
    );
  }

  /** A list gift whose order failed with a price rise. */
  async function failedListGift(g: { url: string; productId: string | null; offerId?: string }) {
    const userId = await newUser();
    const r = await newRound(userId);
    await asListGift(userId, r, g);
    zinc.plan.set(g.url, [{ status: 400, code: "max_price_exceeded" }, "ok"]);
    expect(await approve({ userId, roundId: r.roundId, ideaIds: r.ideaIds }, deps())).toMatchObject({ reason: "price_up" });
    const [failed] = (await orders(r.roundId)).map((o) => o.id as string);
    zinc.calls = [];
    return { userId, r, failed };
  }

  const LIST_GIFTS = [
    { store: "Amazon", url: "https://www.amazon.com/dp/B0LISTGIFT?th=1", productId: "B0LISTGIFT", offerId: "off_B0LISTGIFT", catalog: "amazon:B0LISTGIFT", path: "/products/B0LISTGIFT/offers" },
    { store: "Amazon, another host and seller", url: "https://smile.amazon.com/gp/product/B0LISTGIF2", productId: "B0LISTGIF2", offerId: "off_gone", catalog: "amazon:B0LISTGIF2", path: "/products/B0LISTGIF2/offers" },
    { store: "Amazon, its id saved in lower case", url: "https://www.amazon.com/dp/B0LISTGIFT", productId: "b0listgift", catalog: "amazon:B0LISTGIFT", path: "/products/B0LISTGIFT/offers" },
    { store: "Walmart", url: "https://www.walmart.com/ip/Kettle/123456789", productId: "123456789", catalog: "walmart:123456789", path: "/products/123456789/offers" },
    { store: "Etsy", url: "https://www.etsy.com/listing/6525410/mug", productId: "6525410", catalog: "etsy:6525410", path: "/products/6525410" },
    { store: "a Shopify store", url: "https://www.yetch.store/products/blue-mug", productId: "blue-mug", catalog: "yetch.store:blue-mug", path: "/products/blue-mug" },
    { store: "a Shopify store with a percent-encoded handle", url: "https://yetch.store/products/caf%C3%A9-mug", productId: "café-mug", catalog: "yetch.store:café-mug", path: "/products/caf%C3%A9-mug" },
    ...["/gp/aw/d/", "/product/", "/exec/obidos/ASIN/", "/dp/product/", "/Cedar-Fly-Box/dp/"].map((at) => ({
      store: `Amazon (${at})`,
      url: `https://www.amazon.com${at}b0listgift`,
      productId: "B0LISTGIFT",
      catalog: "amazon:B0LISTGIFT",
      path: "/products/B0LISTGIFT/offers",
    })),
  ];

  it.each(LIST_GIFTS)("a list gift from $store is checked and bought at today's price, one recorded lookup each", async (g) => {
    const { userId, r, failed } = await failedListGift(g);
    zinc.catalog.set(g.catalog, { priceCents: 5000 });
    zinc.products.set(g.url, { priceCents: 5000 });
    const cost = { userId, kind: "lookup_price_check", cents: lookupCents, estimated: true, orderId: failed };

    expect(await quoteFailedOrder({ userId, roundId: r.roundId, orderId: failed }, deps())).toEqual({ oldCents: charge(totalAt(4200)), newCents: charge(totalAt(5000)) });
    expect(zinc.calls).toEqual([`GET ${g.path}`]);
    expect(recordCost.mock.calls).toEqual([[cost]]);

    expect(
      await replace({ userId, roundId: r.roundId, failedOrderId: failed, ideaId: r.ideaIds[0], shownTotalCents: charge(totalAt(5000)) }, deps()),
    ).toEqual({ ok: true, status: "ordered", reason: null });
    expect(offerCalls()).toEqual([`GET ${g.path}`, `GET ${g.path}`]);
    expect(recordCost.mock.calls).toEqual([[cost], [cost]]);
    expect(zinc.posts.at(-1)).toMatchObject({ url: g.url });
    // The stored display name is left as it was.
    const idea = await pg.query("select retailer from concierge.gift_ideas where id = $1", [r.ideaIds[0]]);
    expect(idea.rows[0].retailer).toBe(storeName(g.url));
  });

  it.each([
    { why: "an Amazon link to another product", url: "https://www.amazon.com/dp/B0OTHERONE", productId: "B0LISTGIFT", outcome: "link_mismatch" },
    { why: "another Amazon marketplace's link", url: "https://www.amazon.co.uk/dp/B0LISTGIFT", productId: "B0LISTGIFT", outcome: "other_marketplace" },
    { why: "an Amazon link with no ASIN", url: "https://www.amazon.com/products/B0LISTGIFT", productId: "B0LISTGIFT", outcome: "link_mismatch" },
    { why: "an ASIN saved with another store's link", url: "https://yetch.store/products/blue-mug", productId: "B0LISTGIFT", outcome: "link_mismatch" },
    { why: "a store Zinc only checks", url: "https://www.rei.com/product/123/mug", productId: null, outcome: "no_live_price" },
    { why: "a store Zinc only checks, with an id saved", url: "https://www.rei.com/product/123/mug", productId: "123", outcome: "no_live_price" },
    { why: "a link that names another product than the one priced", url: "https://www.walmart.com/ip/Kettle/123456789", productId: "987654321", outcome: "link_mismatch" },
    { why: "a routable store that was priced from the list", url: "https://www.etsy.com/listing/6525410/mug", productId: null, outcome: "no_live_price" },
  ])("a list gift that can't be re-checked ($why) makes no lookup and records no cost", async (g) => {
    let lines: unknown[] = [];
    const { userId, r, failed } = await failedListGift(g);
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    const quoted = await quoteFailedOrder({ userId, roundId: r.roundId, orderId: failed }, deps()).finally(() => {
      lines = log.mock.calls.map((c) => JSON.parse(String(c[0])));
      log.mockRestore();
    });
    expect(quoted).toBe("unavailable");
    expect(lines).toContainEqual(expect.objectContaining({ event: "order.requote", outcome: g.outcome, lookups: 0, cents: 0 }));
    expect(
      await replace({ userId, roundId: r.roundId, failedOrderId: failed, ideaId: r.ideaIds[0], shownTotalCents: charge(9000) }, deps()),
    ).toEqual({ ok: false, error: "unavailable" });
    expect(zinc.calls).toEqual([]);
    expect(recordCost).not.toHaveBeenCalled();
  });

  it("a list gift with a product id but no link makes no lookup", async () => {
    const { userId, r, failed } = await failedListGift(LIST_GIFTS[0]);
    await pg.query("update concierge.gift_ideas set product_url = null where id = $1", [r.ideaIds[0]]);
    zinc.catalog.set(LIST_GIFTS[0].catalog, { priceCents: 5000 });
    expect(await quoteFailedOrder({ userId, roundId: r.roundId, orderId: failed }, deps())).toBe("unavailable");
    expect(zinc.calls).toEqual([]);
    expect(recordCost).not.toHaveBeenCalled();
  });

  it("a Shopify reply with the store's numeric id counts when its handle matches, and not when it doesn't", async () => {
    const { userId, r, failed } = await failedListGift({ url: "https://yetch.store/products/blue-mug", productId: "blue-mug" });
    const quote = () => quoteFailedOrder({ userId, roundId: r.roundId, orderId: failed }, deps());
    zinc.catalog.set("yetch.store:blue-mug", { priceCents: 5000, productId: "8123456", handle: "blue-mug" });
    expect(await quote()).toEqual({ oldCents: charge(totalAt(4200)), newCents: charge(totalAt(5000)) });
    zinc.catalog.set("yetch.store:blue-mug", { priceCents: 5000, productId: "8123456", handle: "red-mug" });
    expect(await quote()).toBe("unavailable");
  });

  it("a list gift's re-check prefers its own seller over a cheaper buy-box one", async () => {
    const { userId, r, failed } = await failedListGift({ url: "https://www.amazon.com/dp/B0LISTGIFT", productId: "B0LISTGIFT", offerId: "off_own" });
    zinc.catalog.set("amazon:B0LISTGIFT", {
      priceCents: 4500,
      offers: [
        { offerId: "off_best", priceCents: 4500 },
        { offerId: "off_own", priceCents: 5000 },
      ],
    });
    expect(await quoteFailedOrder({ userId, roundId: r.roundId, orderId: failed }, deps())).toEqual({ oldCents: charge(totalAt(4200)), newCents: charge(totalAt(5000)) });
  });

  it("an AI idea is still looked up by its saved store and id, whatever its link", async () => {
    const userId = await newUser();
    const r = await newRound(userId);
    const [failed] = await boughtAndFailed(userId, r, { 0: "max_price_exceeded" });
    await pg.query("update concierge.gift_ideas set product_url = 'https://www.walmart.com/ip/1' where id = $1", [r.ideaIds[0]]);
    zinc.catalog.set(`amazon:${r.productIds[0]}`, { priceCents: 5000 });
    zinc.calls = [];
    expect(await quoteFailedOrder({ userId, roundId: r.roundId, orderId: failed }, deps())).toEqual({ oldCents: charge(totalAt(4200)), newCents: charge(totalAt(5000)) });
    expect(zinc.calls).toEqual([`GET /products/${r.productIds[0]}/offers`]);
  });

  // ─── budget (AC-15, AC-6, AC-7) ───────────────────────────────────────────

  async function placedAndFailed(prices: number[]) {
    const userId = await newUser();
    const r = await newRound(userId, { prices });
    await boughtAndFailed(userId, r, { 1: "out_of_stock" }, [0, 1]);
    const all = await orders(r.roundId);
    const placed = all.find((o) => o.idea_id === r.ideaIds[0])!.id;
    const failed = all.find((o) => o.idea_id === r.ideaIds[1])!.id;
    // $30 placed: Zinc's real total plus the fee. The budget is then $55.
    await pg.query("update concierge.orders set status = 'placed', total_cents = 2900, fee_cents = 100 where id = $1", [placed]);
    await pg.query("update concierge.gift_rounds set budget_cents = 5500 where id = $1", [r.roundId]);
    return { userId, r, failed };
  }

  it("replace counts the round's other placed order against the budget", async () => {
    const { userId, r, failed } = await placedAndFailed([3000, 2000, 2500]);
    const input = { userId, roundId: r.roundId, failedOrderId: failed, ideaId: r.ideaIds[2] };
    expect(await replace(input, deps())).toEqual({ ok: false, error: "needs_confirmation" });
    expect(await orders(r.roundId)).toHaveLength(2);

    expect(await replace({ ...input, overBudgetConfirmed: true }, deps())).toEqual({ ok: true, status: "ordered", reason: null });
    const fresh = (await orders(r.roundId)).find((o) => o.idea_id === r.ideaIds[2]);
    // $30 placed and this gift's whole charge, confirmed: the cap is that charge, so the goods as saved.
    expect(fresh).toMatchObject({ idea_id: r.ideaIds[2], status: "placing", max_price_cents: totalAt(2500), gift_message: "Love you" });
  });

  it("replacing one of two failures says the other still needs a fix, and names the one ordered", async () => {
    const userId = await newUser();
    const r = await newRound(userId, { prices: [3000, 2000, 2500] });
    await boughtAndFailed(userId, r, { 0: "out_of_stock", 1: "out_of_stock" }, [0, 1]);
    const all = await orders(r.roundId);
    const first = all.find((o) => o.idea_id === r.ideaIds[0])!.id;
    const second = all.find((o) => o.idea_id === r.ideaIds[1])!.id;
    const result = await replace({ userId, roundId: r.roundId, failedOrderId: first, ideaId: r.ideaIds[2] }, deps());
    const fresh = (await orders(r.roundId)).find((o) => o.idea_id === r.ideaIds[2])!.id;
    expect(result).toMatchObject({
      ok: true,
      status: "failed",
      gifts: [
        { orderId: second, status: "failed", reason: "out_of_stock" },
        { orderId: fresh, status: "ordered", reason: null },
      ],
    });
  });

  it("replace past the over-budget allowance is refused", async () => {
    const { userId, r, failed } = await placedAndFailed([3000, 2000, 4000]);
    expect(
      await replace({ userId, roundId: r.roundId, failedOrderId: failed, ideaId: r.ideaIds[2], overBudgetConfirmed: true }, deps()),
    ).toEqual({ ok: false, error: "over_budget" });
    expect(await orders(r.roundId)).toHaveLength(2);
  });

  it("replacing with an idea that isn't on offer any more returns replaced", async () => {
    const userId = await newUser();
    const r = await newRound(userId, { prices: [3000, 2000] });
    const [failed] = await boughtAndFailed(userId, r, { 0: "out_of_stock" });
    await pg.query("update concierge.gift_ideas set status = 'rejected' where id = $1", [r.ideaIds[1]]);
    expect(await replace({ userId, roundId: r.roundId, failedOrderId: failed, ideaId: r.ideaIds[1] }, deps())).toEqual({
      ok: false,
      error: "replaced",
    });
    // Nor the same gift again after it went out of stock.
    expect(await replace({ userId, roundId: r.roundId, failedOrderId: failed, ideaId: r.ideaIds[0] }, deps())).toEqual({
      ok: false,
      error: "replaced",
    });
    expect(await orders(r.roundId)).toHaveLength(1);
  });

  // ─── gates and races (AC-19) ──────────────────────────────────────────────

  it("without paid features replace is refused and calls no Zinc", async () => {
    const userId = await newUser();
    const r = await newRound(userId);
    const [failed] = await boughtAndFailed(userId, r, { 0: "max_price_exceeded" });
    zinc.catalog.set(`amazon:${r.productIds[0]}`, { priceCents: 5000 });
    // A saved card is paid features too, so it goes with the flag.
    await pg.query("update concierge.accounts set paid_features = false, stripe_payment_method_id = null where user_id = $1", [userId]);
    zinc.calls = [];
    expect(await quoteFailedOrder({ userId, roundId: r.roundId, orderId: failed }, deps())).toBe("not_allowed");
    expect(
      await replace({ userId, roundId: r.roundId, failedOrderId: failed, ideaId: r.ideaIds[0], shownTotalCents: charge(totalAt(5000)) }, deps()),
    ).toEqual({ ok: false, error: "not_allowed" });
    expect(zinc.calls).toEqual([]);
    expect(await orders(r.roundId)).toHaveLength(1);
  });

  it("another user's round is not_found, and never leased", async () => {
    const userId = await newUser();
    const other = await newUser();
    const r = await newRound(userId, { prices: [3000, 2000] });
    const [failed] = await boughtAndFailed(userId, r, { 0: "out_of_stock" });
    expect(await replace({ userId: other, roundId: r.roundId, failedOrderId: failed, ideaId: r.ideaIds[1] }, deps())).toEqual({
      ok: false,
      error: "not_found",
    });
    expect(await quoteFailedOrder({ userId: other, roundId: r.roundId, orderId: failed }, deps())).toBe("not_allowed");
    expect((await round(r.roundId)).locked_until).toBeNull();
  });

  it("two replaces at once: one order, the other busy", async () => {
    const userId = await newUser();
    const r = await newRound(userId, { prices: [3000, 2000] });
    const [failed] = await boughtAndFailed(userId, r, { 0: "out_of_stock" });
    zinc.posts = [];
    let open!: () => void;
    zinc.gate = new Promise<void>((res) => (open = res));
    const posted = new Promise<void>((res) => (zinc.onPost = res));
    const input = { userId, roundId: r.roundId, failedOrderId: failed, ideaId: r.ideaIds[1] };
    const first = replace(input, deps());
    await posted;
    const second = await replace(input, deps());
    open();
    expect(second).toEqual({ ok: false, error: "busy" });
    expect(await first).toEqual({ ok: true, status: "ordered", reason: null });
    expect(zinc.posts).toHaveLength(1);
    expect((await orders(r.roundId)).filter((o) => o.status !== "failed")).toHaveLength(1);
    // Once done, the same replace is refused: the failure is dealt with.
    expect(await replace(input, deps())).toMatchObject({ ok: false });
    expect(await orders(r.roundId)).toHaveLength(2);
  });

  // ─── an address failure (AC-15a, T61) ─────────────────────────────────────

  it("an address_rejected gift isn't resent to the person's own address while it's the address the store refused", async () => {
    const userId = await newUser();
    const r = await newRound(userId);
    // A list owner shares an address; the buyer saved the same one on the person.
    const owner = await newUser();
    await pg.query(
      `insert into public.account_addresses (user_id, recipient_first_name, recipient_last_name, address_line1, city, state, zip, share_for_gifts)
       values ($1, 'Sam', 'Rivera', '44 Shared St', 'Akron', 'OH', '44301', true)`,
      [owner],
    );
    const list = await pg.query("insert into lists.lists (owner_id, title) values ($1, 'Birthday') returning id, share_token", [owner]);
    await pg.query("insert into lists.person_links (person_id, buyer_id, list_id, share_token) values ($1, $2, $3, $4)", [
      r.personId,
      userId,
      list.rows[0].id,
      list.rows[0].share_token,
    ]);
    await pg.query("update public.people set linked_user_id = $2 where id = $1", [r.personId, owner]);
    await pg.query(
      `update public.people set recipient_first_name = 'Sam', recipient_last_name = 'Rivera', address_line1 = '44 Shared St',
              city = 'Akron', state = 'OH', zip = '44301' where id = $1`,
      [r.personId],
    );
    const [failed] = await boughtAndFailed(userId, r, { 0: "invalid_shipping_address" });
    expect((await orders(r.roundId))[0]).toMatchObject({ status: "failed", failure_type: "address_rejected", address_source: "shared" });
    // The owner stops sharing, so the person's own address is the one to use now.
    await pg.query("update public.account_addresses set share_for_gifts = false where user_id = $1", [owner]);
    zinc.posts = [];
    const again = () => replace({ userId, roundId: r.roundId, failedOrderId: failed, ideaId: r.ideaIds[0] }, deps());

    // It's the address the store refused: not sent there again.
    expect(await again()).toEqual({ ok: false, error: "no_address" });
    expect(await orders(r.roundId)).toHaveLength(1);
    expect(zinc.posts).toEqual([]);

    // Fixed on the person: it ships there.
    await pg.query("update public.people set address_line1 = '46 Shared St' where id = $1", [r.personId]);
    expect(await again()).toEqual({ ok: true, status: "ordered", reason: null });
    expect(zinc.posts).toEqual([expect.objectContaining({ city: "Akron" })]);
  });

  it("an address_rejected gift re-bought to the buyer ships to the buyer, with the shared address still present", async () => {
    const userId = await newUser();
    const r = await newRound(userId);
    // A list owner shares their address for this person.
    const owner = await newUser();
    await pg.query(
      `insert into public.account_addresses (user_id, recipient_first_name, recipient_last_name, address_line1, city, state, zip, share_for_gifts)
       values ($1, 'Sam', 'Rivera', '44 Shared St', 'Akron', 'OH', '44301', true)`,
      [owner],
    );
    const list = await pg.query("insert into lists.lists (owner_id, title) values ($1, 'Birthday') returning id, share_token", [owner]);
    await pg.query("insert into lists.person_links (person_id, buyer_id, list_id, share_token) values ($1, $2, $3, $4)", [
      r.personId,
      userId,
      list.rows[0].id,
      list.rows[0].share_token,
    ]);
    await pg.query("update public.people set linked_user_id = $2 where id = $1", [r.personId, owner]);
    await pg.query(
      `insert into public.account_addresses (user_id, recipient_first_name, recipient_last_name, address_line1, city, state, zip)
       values ($1, 'Bo', 'Buyer', '5 Home Rd', 'Columbus', 'OH', '43215')`,
      [userId],
    );
    const [failed] = await boughtAndFailed(userId, r, { 0: "invalid_shipping_address" });
    expect((await orders(r.roundId))[0]).toMatchObject({ status: "failed", failure_type: "address_rejected", address_source: "shared" });
    zinc.posts = [];

    // Never back to the recipient: the shared address is still there.
    expect(await replace({ userId, roundId: r.roundId, failedOrderId: failed, ideaId: r.ideaIds[0] }, deps())).toEqual({
      ok: false,
      error: "no_address",
    });
    expect(
      await replace({ userId, roundId: r.roundId, failedOrderId: failed, ideaId: r.ideaIds[0], shipTo: { kind: "buyer" } }, deps()),
    ).toEqual({ ok: true, status: "ordered", reason: null });
    const fresh = (await orders(r.roundId))[1];
    expect(fresh).toMatchObject({ idea_id: r.ideaIds[0], status: "placing", ship_to: "buyer", address_source: "own" });
    expect(zinc.posts).toEqual([expect.objectContaining({ ref: fresh.id, city: "Columbus" })]);
    const shared = await pg.query("select share_for_gifts from public.account_addresses where user_id = $1", [owner]);
    expect(shared.rows[0].share_for_gifts).toBe(true);
  });

  it("a relink while a replacement is bought is busy; the next one records the new owner (AC-1)", async () => {
    const userId = await newUser();
    const r = await newRound(userId, { prices: [3000, 2000] });
    /** A list owner sharing an address in `city`, and the person linked to their list. */
    const linkTo = async (city: string) => {
      const owner = await newUser();
      await pg.query(
        `insert into public.account_addresses (user_id, recipient_first_name, recipient_last_name, address_line1, city, state, zip, share_for_gifts)
         values ($1, 'Sam', 'Rivera', '44 Shared St', $2, 'OH', '44301', true)`,
        [owner, city],
      );
      const list = await pg.query("insert into lists.lists (owner_id, title) values ($1, 'Birthday') returning id, share_token", [owner]);
      await pg.query("delete from lists.person_links where person_id = $1", [r.personId]);
      await pg.query("insert into lists.person_links (person_id, buyer_id, list_id, share_token) values ($1, $2, $3, $4)", [
        r.personId,
        userId,
        list.rows[0].id,
        list.rows[0].share_token,
      ]);
      return owner;
    };
    const first = await linkTo("Akron");
    const [failed] = await boughtAndFailed(userId, r, { 0: "out_of_stock" });
    expect((await pg.query("select address_owner_id from concierge.orders where id = $1", [failed])).rows).toEqual([{ address_owner_id: first }]);
    zinc.posts = [];

    // The buyer relinks the person right after the replacement read the shared address.
    let second: string | null = null;
    const real = deps().db;
    const racing = new Proxy(real, {
      get(target, prop, receiver) {
        if (prop !== "rpc") return Reflect.get(target, prop, receiver);
        return async (fn: string, args: Record<string, unknown>) => {
          const res = await (target.rpc as (f: string, a: unknown) => PromiseLike<unknown>).call(target, fn, args);
          if (fn === "shared_address_for_person" && second === null) second = await linkTo("Toledo");
          return res;
        };
      },
    });
    const input = { userId, roundId: r.roundId, failedOrderId: failed, ideaId: r.ideaIds[1] };
    expect(await replace(input, deps({ db: racing }))).toEqual({ ok: false, error: "busy" });
    expect(await orders(r.roundId)).toHaveLength(1);
    expect(zinc.posts).toEqual([]);

    // Bought again, it goes to the owner the person links to now, and says so.
    expect(await replace(input, deps())).toEqual({ ok: true, status: "ordered", reason: null });
    const fresh = await pg.query("select address_owner_id from concierge.orders where round_id = $1 and idea_id = $2", [r.roundId, r.ideaIds[1]]);
    expect(fresh.rows).toEqual([{ address_owner_id: second }]);
    expect(zinc.posts).toEqual([expect.objectContaining({ city: "Toledo" })]);
  });

  // ─── a card that couldn't be charged (AC-4, AC-6, AC-15) ──────────────────

  /**
   * No app key here, so the orders below stay held (paused) and nothing reaches Zinc's order API:
   * each test fails them by hand.
   */
  const unsent = (over: Partial<PurchaseDeps & QuoteDeps> = {}) => deps({ connectKey: null, ...over });

  // The price plus the margin, plus the fee at that price; the budget only ever lowers it.
  const most = (goods: number, F: FeeInputs, marginPct = 10, budget = 10000) =>
    chargeCents(goodsCapCents(Math.min(budget, chargeCents(Math.floor((goods * (100 + marginPct)) / 100), F)), F), F);

  /**
   * The idea's saved goods set to `goods`, with a price, shipping and tax that add up to it at the
   * person's Ohio rate, as a real idea's do. A card approval re-prices at that address, so it then
   * arrives at the same figures. Its total is the goods, as a new idea's is (planning 72).
   */
  async function goodsAddingUp(userId: string, ideaId: string, goods: number): Promise<void> {
    const bps = (await pg.query("select rate_bps from concierge.tax_rate_bps($1, 'OH', '45402', null)", [userId])).rows[0].rate_bps as number;
    const price = Math.floor((goods * 10000) / (10000 + bps));
    const tax = Math.floor((price * bps + 5000) / 10000);
    await pg.query("update concierge.gift_ideas set price_cents = $2, est_shipping_cents = $3, est_tax_cents = $4, goods_cents = $5, est_total_cents = $5 where id = $1", [
      ideaId,
      price,
      goods - price - tax,
      tax,
      goods,
    ]);
  }

  /** Approved by card, then declined: card_needed, and the account's card cleared. A new card is then saved. */
  async function cardNeeded(userId: string, r: Round, goods: number): Promise<string> {
    await goodsAddingUp(userId, r.ideaIds[0], goods);
    const F = await todaysFees();
    expect(await approveAndBuy({ userId, roundId: r.roundId, ideaIds: [r.ideaIds[0]], shownMaxCents: most(goods, F) }, unsent())).toMatchObject({ ok: true });
    return declineAndReplaceCard(userId, r);
  }
  async function declineAndReplaceCard(userId: string, r: Round): Promise<string> {
    const held = (await pg.query("select id from concierge.orders where round_id = $1 and status = 'held'", [r.roundId])).rows[0].id as string;
    await pg.query("select concierge.fail_order($1, 'card_declined')", [held]);
    expect((await pg.query("select failure_type from concierge.orders where id = $1", [held])).rows[0].failure_type).toBe("card_needed");
    await pg.query("update concierge.accounts set stripe_payment_method_id = $2 where user_id = $1", [userId, `pm_test_${randomUUID()}`]);
    return held;
  }

  it("a card_needed gift is bought again at today's price, twice in a row, each time a new order with today's fees", async () => {
    const userId = await newUser();
    const r = await newRound(userId, { prices: [2259] });
    const F = await todaysFees();
    const failed = await cardNeeded(userId, r, 2259);

    // Today the gift costs $50.00, with free shipping: its goods are the price and the tax estimate.
    zinc.catalog.set(`amazon:${r.productIds[0]}`, { priceCents: 5000 });
    const goods = totalAt(5000);
    // Check today's price shows both as this buyer pays them: whole charges, fee included.
    expect(await quoteFailedOrder({ userId, roundId: r.roundId, orderId: failed }, unsent())).toEqual({ oldCents: chargeCents(2259, F), newCents: chargeCents(goods, F) });
    const input = { userId, roundId: r.roundId, failedOrderId: failed, ideaId: r.ideaIds[0], shownTotalCents: chargeCents(totalAt(5000), F) };
    expect(await replaceFailedOrder({ ...input, shownMaxCents: most(goods, F) - 1 }, unsent())).toEqual({ ok: false, error: "price_changed", neverMoreThanCents: most(goods, F) });
    expect(await replaceFailedOrder({ ...input, shownMaxCents: most(goods, F) }, unsent())).toMatchObject({ ok: true });
    const idea = (await pg.query("select est_total_cents, goods_cents from concierge.gift_ideas where id = $1", [r.ideaIds[0]])).rows[0];
    expect(idea).toEqual({ est_total_cents: totalAt(5000), goods_cents: goods });
    const fresh = (
      await pg.query(
        "select id, idempotency_key, funding_mode, max_charge_cents, margin_cents, card_fee_bps, payment_method_id from concierge.orders where round_id = $1 and status = 'held'",
        [r.roundId],
      )
    ).rows[0];
    expect(fresh).toMatchObject({ funding_mode: "connect", max_charge_cents: most(goods, F), margin_cents: F.marginCents, card_fee_bps: F.cardFeeBps });

    // Declined again: bought again once more, under a new idempotency key.
    const again = await declineAndReplaceCard(userId, r);
    expect(again).toBe(fresh.id);
    expect(await replaceFailedOrder({ ...input, failedOrderId: again, shownMaxCents: most(goods, F) }, unsent())).toMatchObject({ ok: true });
    const keys = (await pg.query("select idempotency_key from concierge.orders where round_id = $1", [r.roundId])).rows.map((o) => o.idempotency_key);
    expect(new Set(keys).size).toBe(3);
  });

  it("an idea saved with Zinc's old wallet fee in its total keeps it through a re-buy at today's price", async () => {
    const userId = await newUser();
    const r = await newRound(userId, { prices: [2259] });
    const F = await todaysFees();
    await goodsAddingUp(userId, r.ideaIds[0], 2259);
    // Saved before the wallet went: its total is the goods plus the $1.00 order fee.
    await pg.query("update concierge.gift_ideas set est_total_cents = goods_cents + 100 where id = $1", [r.ideaIds[0]]);
    expect(await approveAndBuy({ userId, roundId: r.roundId, ideaIds: [r.ideaIds[0]], shownMaxCents: most(2259, F) }, unsent())).toMatchObject({ ok: true });
    const failed = await declineAndReplaceCard(userId, r);

    // The charge is worked out from the goods alone; the total keeps what it held beyond them.
    zinc.catalog.set(`amazon:${r.productIds[0]}`, { priceCents: 5000 });
    const goods = totalAt(5000);
    expect(await quoteFailedOrder({ userId, roundId: r.roundId, orderId: failed }, unsent())).toEqual({ oldCents: chargeCents(2259, F), newCents: chargeCents(goods, F) });
    const input = { userId, roundId: r.roundId, failedOrderId: failed, ideaId: r.ideaIds[0], shownTotalCents: chargeCents(goods, F), shownMaxCents: most(goods, F) };
    expect(await replaceFailedOrder(input, unsent())).toMatchObject({ ok: true });
    const idea = (await pg.query("select est_total_cents, goods_cents from concierge.gift_ideas where id = $1", [r.ideaIds[0]])).rows[0];
    expect(idea).toEqual({ est_total_cents: goods + 100, goods_cents: goods });
  });

  it("a card_needed gift that can't be quoted today is bought at its saved estimate, still capped", async () => {
    const userId = await newUser();
    const r = await newRound(userId, { prices: [2259] });
    // Priced from a list: no product id, so there's nothing to look up.
    await pg.query("update concierge.gift_ideas set retailer_product_id = null where id = $1", [r.ideaIds[0]]);
    const F = await todaysFees();
    const failed = await cardNeeded(userId, r, 2259);
    zinc.calls = [];
    const result = await replaceFailedOrder(
      { userId, roundId: r.roundId, failedOrderId: failed, ideaId: r.ideaIds[0], shownTotalCents: chargeCents(2259, F), shownMaxCents: most(2259, F) },
      unsent(),
    );
    expect(result).toMatchObject({ ok: true });
    expect(offerCalls()).toEqual([]);
    const fresh = (await pg.query("select max_price_cents, max_charge_cents from concierge.orders where round_id = $1 and status = 'held'", [r.roundId])).rows[0];
    expect(fresh).toEqual({ max_price_cents: Math.floor((2259 * 110) / 100), max_charge_cents: most(2259, F) });
    expect((await pg.query("select goods_cents from concierge.gift_ideas where id = $1", [r.ideaIds[0]])).rows[0].goods_cents).toBe(2259);
  });

  // ─── a card gift the store couldn't take ──────────────────────────────────

  /** Approved by card, then the store couldn't take it: failure_type 'failed'. */
  async function storeFailed(userId: string, r: Round, goods: number): Promise<string> {
    await goodsAddingUp(userId, r.ideaIds[0], goods);
    const F = await todaysFees();
    expect(await approveAndBuy({ userId, roundId: r.roundId, ideaIds: [r.ideaIds[0]], shownMaxCents: most(goods, F) }, unsent())).toMatchObject({ ok: true });
    return failHeld(r);
  }
  async function failHeld(r: Round): Promise<string> {
    const held = (await pg.query("select id from concierge.orders where round_id = $1 and status = 'held'", [r.roundId])).rows[0].id as string;
    await pg.query("select concierge.fail_order($1, 'failed')", [held]);
    expect((await pg.query("select failure_type from concierge.orders where id = $1", [held])).rows[0].failure_type).toBe("failed");
    return held;
  }
  async function withRetries(n: string | null, run: () => Promise<void>) {
    const was = (await pg.query("select value from concierge.app_settings where key = 'store_failure_retries_per_gift'")).rows[0]?.value;
    if (n === null) await pg.query("delete from concierge.app_settings where key = 'store_failure_retries_per_gift'");
    else await pg.query("update concierge.app_settings set value = $1 where key = 'store_failure_retries_per_gift'", [n]);
    try {
      await run();
    } finally {
      await pg.query(
        `insert into concierge.app_settings (key, value) values ('store_failure_retries_per_gift', $1)
         on conflict (key) do update set value = excluded.value`,
        [was ?? "1"],
      );
    }
  }

  it("AC-2, AC-4: a card gift the store couldn't take is tried again at today's price, as a new order with a new idempotency key", async () => {
    const userId = await newUser();
    const r = await newRound(userId, { prices: [2259] });
    const F = await todaysFees();
    const failed = await storeFailed(userId, r, 2259);

    zinc.catalog.set(`amazon:${r.productIds[0]}`, { priceCents: 5000 });
    const goods = totalAt(5000);
    expect(await quoteFailedOrder({ userId, roundId: r.roundId, orderId: failed }, unsent())).toEqual({ oldCents: chargeCents(2259, F), newCents: chargeCents(goods, F) });
    const input = { userId, roundId: r.roundId, failedOrderId: failed, ideaId: r.ideaIds[0], shownTotalCents: chargeCents(totalAt(5000), F) };
    // "Most you'll pay" is sent and checked, as on any card buy.
    expect(await replaceFailedOrder({ ...input, shownMaxCents: most(goods, F) - 1 }, unsent())).toEqual({ ok: false, error: "price_changed", neverMoreThanCents: most(goods, F) });
    expect(await replaceFailedOrder({ ...input, shownMaxCents: most(goods, F) }, unsent())).toMatchObject({ ok: true });

    const rows = (await pg.query("select id, idempotency_key, status, resolved, max_charge_cents from concierge.orders where round_id = $1 order by created_at", [r.roundId])).rows;
    expect(rows).toHaveLength(2);
    expect(rows[0]).toMatchObject({ id: failed, status: "failed", resolved: true });
    expect(rows[1]).toMatchObject({ status: "held", resolved: false, max_charge_cents: most(goods, F) });
    expect(rows[1].idempotency_key).not.toBe(rows[0].idempotency_key);
    // The idea's saved price follows today's.
    expect((await pg.query("select goods_cents from concierge.gift_ideas where id = $1", [r.ideaIds[0]])).rows[0].goods_cents).toBe(goods);
    // A second tap while the retry is live buys nothing more.
    expect(await replaceFailedOrder({ ...input, shownMaxCents: most(goods, F) }, unsent())).toEqual({ ok: false, error: "not_current" });
  });

  /** Zinc refuses every lookup: Buy's re-check can't be had. */
  const lookupDown = () => unsent({ lookup: { http: { base: "https://zinc.test", timeoutMs: 1000, fetch: zinc.fetch }, key: "zn_not_known" } });
  const heldCaps = async (roundId: string) =>
    (await pg.query("select max_price_cents, max_charge_cents from concierge.orders where round_id = $1 and status = 'held'", [roundId])).rows[0];

  // Production order 74d123ff (2026-12-04): the page showed today's quote, but a Buy whose own
  // re-check couldn't be had fell back to the idea's saved estimate, so the order was capped from
  // a quote the buyer never saw.
  it("a store retry whose re-check at Buy can't be had is capped from the total shown, never the saved estimate", async () => {
    const userId = await newUser();
    const r = await newRound(userId, { prices: [2259] });
    const F = await todaysFees();
    const failed = await storeFailed(userId, r, 2259);
    zinc.catalog.set(`amazon:${r.productIds[0]}`, { priceCents: 5000 });
    const goods = totalAt(5000);
    const quote = await quoteFailedOrder({ userId, roundId: r.roundId, orderId: failed }, unsent());
    expect(quote).toEqual({ oldCents: chargeCents(2259, F), newCents: chargeCents(goods, F) });

    const input = { userId, roundId: r.roundId, failedOrderId: failed, ideaId: r.ideaIds[0], shownTotalCents: chargeCents(goods, F), shownMaxCents: most(goods, F) };
    expect(await replaceFailedOrder(input, lookupDown())).toMatchObject({ ok: true });
    expect(await heldCaps(r.roundId)).toEqual({ max_price_cents: goodsCapCents(most(goods, F), F), max_charge_cents: most(goods, F) });
  });

  it("a card_needed re-buy whose re-check at Buy can't be had is refused when its saved estimate is above the total shown", async () => {
    const userId = await newUser();
    const r = await newRound(userId, { prices: [2259] });
    const F = await todaysFees();
    const failed = await cardNeeded(userId, r, 2259);
    // Today it's cheaper than the saved estimate, and the page shows that.
    zinc.catalog.set(`amazon:${r.productIds[0]}`, { priceCents: 1000 });
    const quote = await quoteFailedOrder({ userId, roundId: r.roundId, orderId: failed }, unsent());
    if (typeof quote === "string") throw new Error(quote);
    expect(quote.newCents).toBeLessThan(chargeCents(2259, F));

    const shownMax = most(goodsCapCents(quote.newCents, F), F);
    const input = { userId, roundId: r.roundId, failedOrderId: failed, ideaId: r.ideaIds[0], shownTotalCents: quote.newCents, shownMaxCents: shownMax };
    // Buy can't look it up, and the saved estimate is dearer than what the page showed.
    expect(await replaceFailedOrder(input, lookupDown())).toEqual({ ok: false, error: "price_changed" });
    expect(await orders(r.roundId)).toEqual([expect.objectContaining({ status: "failed", resolved: false })]);
  });

  it("a card re-buy dearer at Buy than the page showed is refused; cheaper, it's bought and capped from the total shown", async () => {
    const userId = await newUser();
    const r = await newRound(userId, { prices: [2259] });
    const F = await todaysFees();
    const failed = await storeFailed(userId, r, 2259);
    zinc.catalog.set(`amazon:${r.productIds[0]}`, { priceCents: 5000 });
    const goods = totalAt(5000);
    await quoteFailedOrder({ userId, roundId: r.roundId, orderId: failed }, unsent());
    const input = { userId, roundId: r.roundId, failedOrderId: failed, ideaId: r.ideaIds[0], shownTotalCents: chargeCents(goods, F), shownMaxCents: most(goods, F) };

    zinc.catalog.set(`amazon:${r.productIds[0]}`, { priceCents: 5600 });
    expect(await replaceFailedOrder(input, unsent())).toEqual({ ok: false, error: "price_changed" });
    expect(await orders(r.roundId)).toHaveLength(1);

    zinc.catalog.set(`amazon:${r.productIds[0]}`, { priceCents: 4000 });
    expect(await replaceFailedOrder(input, unsent())).toMatchObject({ ok: true });
    expect(await heldCaps(r.roundId)).toEqual({ max_price_cents: goodsCapCents(most(goods, F), F), max_charge_cents: most(goods, F) });
    // The idea keeps the quote shown, so placing's cap re-check works from it, not the cheaper re-check.
    expect((await pg.query("select goods_cents from concierge.gift_ideas where id = $1", [r.ideaIds[0]])).rows[0].goods_cents).toBe(goods);
  });

  it("a price-rise re-buy cheaper at Buy than the page showed is bought, capped from the total shown", async () => {
    const userId = await newUser();
    const r = await newRound(userId);
    const [failed] = await boughtAndFailed(userId, r, { 0: "max_price_exceeded" });
    zinc.catalog.set(`amazon:${r.productIds[0]}`, { priceCents: 5000 });
    zinc.products.set(urlOf(r.ideaIds[0]), { priceCents: 4800 });
    expect(await quoteFailedOrder({ userId, roundId: r.roundId, orderId: failed }, deps())).toMatchObject({ newCents: charge(totalAt(5000)) });
    zinc.catalog.set(`amazon:${r.productIds[0]}`, { priceCents: 4800 });
    expect(
      await replace({ userId, roundId: r.roundId, failedOrderId: failed, ideaId: r.ideaIds[0], shownTotalCents: charge(totalAt(5000)) }),
    ).toEqual({ ok: true, status: "ordered", reason: null });
    expect((await orders(r.roundId))[1]).toMatchObject({ status: "placing", max_price_cents: Math.floor((totalAt(5000) * 110) / 100) });
  });

  it("a price-rise re-buy without the app's lookup key is unavailable, and buys nothing", async () => {
    const userId = await newUser();
    const r = await newRound(userId);
    const [failed] = await boughtAndFailed(userId, r, { 0: "max_price_exceeded" });
    expect(
      await replace({ userId, roundId: r.roundId, failedOrderId: failed, ideaId: r.ideaIds[0], shownTotalCents: charge(totalAt(5000)) }, { ...deps(), lookup: null }),
    ).toEqual({ ok: false, error: "unavailable" });
    expect(await orders(r.roundId)).toHaveLength(1);
  });

  it("a card re-buy with no total shown is refused, as a price rise's is", async () => {
    const userId = await newUser();
    const r = await newRound(userId, { prices: [2259] });
    const F = await todaysFees();
    const failed = await storeFailed(userId, r, 2259);
    zinc.catalog.set(`amazon:${r.productIds[0]}`, { priceCents: 5000 });
    zinc.calls = [];
    const input = { userId, roundId: r.roundId, failedOrderId: failed, ideaId: r.ideaIds[0], shownMaxCents: most(totalAt(5000), F) };
    expect(await replaceFailedOrder(input, unsent())).toEqual({ ok: false, error: "price_changed" });
    // Refused before any paid lookup.
    expect(offerCalls()).toEqual([]);
  });

  it("a card gift Zinc cancelled before the store bought it can be tried again", async () => {
    const userId = await newUser();
    const r = await newRound(userId, { prices: [2259] });
    const F = await todaysFees();
    await goodsAddingUp(userId, r.ideaIds[0], 2259);
    expect(await approveAndBuy({ userId, roundId: r.roundId, ideaIds: [r.ideaIds[0]], shownMaxCents: most(2259, F) }, unsent())).toMatchObject({ ok: true });
    const cancelled = (await pg.query("select id from concierge.orders where round_id = $1 and status = 'held'", [r.roundId])).rows[0].id as string;
    await pg.query("update concierge.orders set status = 'placing', hold_reason = null where id = $1", [cancelled]);
    const res = (await pg.query("select * from concierge.store_cancel_order($1, $2, current_date, null)", [userId, cancelled])).rows[0];
    expect(res).toMatchObject({ round_status: "needs_attention", applied: true });

    zinc.catalog.set(`amazon:${r.productIds[0]}`, { priceCents: 5000 });
    const goods = totalAt(5000);
    const input = { userId, roundId: r.roundId, failedOrderId: cancelled, ideaId: r.ideaIds[0], shownTotalCents: chargeCents(totalAt(5000), F) };
    expect(await replaceFailedOrder({ ...input, shownMaxCents: most(goods, F) }, unsent())).toMatchObject({ ok: true });
    const rows = (await pg.query("select id, status, resolved from concierge.orders where round_id = $1 order by created_at", [r.roundId])).rows;
    expect(rows).toEqual([
      { id: cancelled, status: "failed", resolved: true },
      expect.objectContaining({ status: "held", resolved: false }),
    ]);
  });

  it("AC-3: once the retry fails too, the gift can't be tried a third time, and nothing is looked up", async () => {
    const userId = await newUser();
    const r = await newRound(userId, { prices: [2259] });
    const F = await todaysFees();
    const failed = await storeFailed(userId, r, 2259);
    const input = { userId, roundId: r.roundId, failedOrderId: failed, ideaId: r.ideaIds[0], shownTotalCents: chargeCents(totalAt(5000), F) };
    zinc.catalog.set(`amazon:${r.productIds[0]}`, { priceCents: 5000 });
    const goods = totalAt(5000);
    expect(await replaceFailedOrder({ ...input, shownMaxCents: most(goods, F) }, unsent())).toMatchObject({ ok: true });
    const again = await failHeld(r);

    zinc.calls = [];
    expect(await quoteFailedOrder({ userId, roundId: r.roundId, orderId: again }, unsent())).toBe("retried");
    expect(await replaceFailedOrder({ ...input, failedOrderId: again, shownMaxCents: most(goods, F) }, unsent())).toEqual({ ok: false, error: "retried" });
    expect(offerCalls()).toEqual([]);
    expect(await orders(r.roundId)).toHaveLength(2);

    // The limit is the setting's: at 2, a second retry goes through.
    await withRetries("2", async () => {
      expect(await replaceFailedOrder({ ...input, failedOrderId: again, shownMaxCents: most(goods, F) }, unsent())).toMatchObject({ ok: true });
    });
  });

  it("AC-3: the database refuses a retry past the limit even when asked directly", async () => {
    const userId = await newUser();
    const r = await newRound(userId, { prices: [2259] });
    const F = await todaysFees();
    const failed = await storeFailed(userId, r, 2259);
    await withRetries("0", async () => {
      const lock = (await pg.query("select locked_until::text as locked_until from concierge.claim_round_now($1, now())", [r.roundId])).rows[0].locked_until;
      const order = { idea_id: r.ideaIds[0], max_price_cents: 2500, margin_cents: F.marginCents, zinc_fee_cents: F.zincFeeCents, card_fee_bps: F.cardFeeBps, card_fee_fixed_cents: F.cardFeeFixedCents, ship_to: "recipient", address_source: "own", address: {} };
      await expect(pg.query("select * from concierge.replace_failed_order($1, $2, $3, $4, $5)", [r.roundId, userId, lock, failed, order])).rejects.toThrow(
        "replace_failed_order: retried",
      );
    });
    expect(await orders(r.roundId)).toHaveLength(1);
  });

  it("AC-3: with the setting at 0 or missing, nothing is tried again", async () => {
    const userId = await newUser();
    const r = await newRound(userId, { prices: [2259] });
    const F = await todaysFees();
    const failed = await storeFailed(userId, r, 2259);
    const input = { userId, roundId: r.roundId, failedOrderId: failed, ideaId: r.ideaIds[0], shownMaxCents: most(2259, F) };
    await withRetries("0", async () => {
      expect(await quoteFailedOrder({ userId, roundId: r.roundId, orderId: failed }, unsent())).toBe("retried");
      expect(await replaceFailedOrder(input, unsent())).toEqual({ ok: false, error: "retried" });
    });
    await withRetries(null, async () => {
      await expect(replaceFailedOrder(input, unsent())).rejects.toThrow(/store_failure_retries_per_gift/);
    });
    expect(await orders(r.roundId)).toHaveLength(1);
  });
});
