// A card buyer's approval prices the picks at where they ship, on the real local database (E5),
// with only Zinc faked: the figure the buy screen's quote showed is the one approval checks, the
// card hold and max_price follow it, the re-priced totals are saved on the bought idea, and a
// wallet buyer still buys at the saved estimate.
import { randomUUID } from "node:crypto";
import { createClient } from "@supabase/supabase-js";
import { Client } from "pg";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi, type MockInstance } from "vitest";
import type { Database } from "@gifts-af/core";
import { LOCAL_DB, localStack, ownStaleOrders } from "../../../test/local-db";
import { approveAndBuy, type ApproveInput } from "../purchase/approve";
import { quoteRound, type RoundQuote } from "../purchase/quote";
import type { PurchaseDeps } from "../purchase/store";
import { connectKey } from "../zinc/orders";
import { FakeZinc } from "./fake-zinc";

vi.mock("server-only", () => ({}));

const stack = await localStack({ api: true });
const supabase = stack?.supabase ?? null;

const APP_KEY = `zn_test_app_${randomUUID()}`;
const SWITCHES = ["zinc_ordering_enabled", "connect_enabled", "tax_by_address_enabled"];

const typed = (state: string, zip: string, city: string) => ({ firstName: "Ann", lastName: "Lee", line1: "1 Main St", line2: "", city, state, zip });
const NY = typed("NY", "12207", "Albany");
const LA = typed("LA", "70112", "New Orleans");

describe.skipIf(!stack)("approveAndBuy prices a card buyer's picks at the destination (real local database, fake Zinc)", () => {
  let pg: Client;
  const users: string[] = [];
  let zinc: FakeZinc;
  let was: { key: string; value: string }[];
  let texasWas: number;
  let log: MockInstance<typeof console.log>;

  beforeAll(async () => {
    pg = new Client({ connectionString: LOCAL_DB });
    await pg.connect();
    was = (await pg.query("select key, value::text from concierge.app_settings where key = any($1)", [SWITCHES])).rows;
    texasWas = (await pg.query("select combined_rate_bps from concierge.sales_tax_rates where state_code = 'TX'")).rows[0].combined_rate_bps;
  });
  afterAll(async () => {
    for (const { key, value } of was) await pg.query("update concierge.app_settings set value = $1::jsonb where key = $2", [value, key]);
    await pg.query("update concierge.sales_tax_rates set combined_rate_bps = $1 where state_code = 'TX'", [texasWas]);
    if (users.length) await pg.query("delete from auth.users where id = any($1::uuid[])", [users]);
    await pg.end();
  });
  beforeEach(async () => {
    await pg.query("update concierge.app_settings set value = '1' where key = any($1)", [SWITCHES]);
    zinc = new FakeZinc((key) => key === APP_KEY || users.some((u) => key === `zn_test_${u}`));
    log = vi.spyOn(console, "log").mockImplementation(() => {});
  });
  afterEach(() => log.mockRestore());

  const deps = (db: PurchaseDeps["db"] = ownStaleOrders(createClient<Database>(supabase!.url, supabase!.serviceRoleKey, { auth: { persistSession: false } }), users)): PurchaseDeps => ({
    db,
    http: { base: "https://zinc.test", timeoutMs: 1000, fetch: zinc.fetch },
    env: "test",
    webhookBaseUrl: "https://giftsaf.test",
    now: new Date(),
    settings: { feeCents: 100, marginPct: 10 },
    advanceRound: async () => "advanced",
    sleep: async () => {},
    clock: () => 0,
    connectKey: connectKey(APP_KEY),
  });

  const events = (name: string) =>
    log.mock.calls.map((c) => JSON.parse(String(c[0])) as Record<string, unknown>).filter((e) => e.event === name);

  // ─── fixtures ─────────────────────────────────────────────────────────────

  async function newUser(mode: "connect" | "zinc_wallet"): Promise<string> {
    const id = randomUUID();
    users.push(id);
    await pg.query(
      `insert into auth.users (id, instance_id, aud, role, email, raw_user_meta_data, created_at, updated_at)
       values ($1, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', $2, '{}', now(), now())`,
      [id, `approve-tax-${id}@example.com`],
    );
    if (mode === "connect") {
      await pg.query(
        `insert into concierge.accounts (user_id, paid_features, buyer_phone, funding_mode, stripe_customer_id, stripe_payment_method_id, over_budget_pct)
         values ($1, true, '5555550100', 'connect', $2, $3, 10)`,
        [id, `cus_${id}`, `pm_${id}`],
      );
    } else {
      await pg.query("insert into concierge.accounts (user_id, paid_features, buyer_phone, funding_mode, over_budget_pct) values ($1, true, '5555550100', 'zinc_wallet', 10)", [id]);
      await pg.query("select concierge.zinc_store_secrets($1, $2, $3, $4, 'test')", [id, `zn_test_${id}`, `zn_whsec_${randomUUID()}`, randomUUID()]);
    }
    return id;
  }

  /** A person with no address, or their own Texas one. */
  async function person(userId: string, texas = false): Promise<string> {
    const sql = texas
      ? `insert into public.people (user_id, name, relationship, recipient_first_name, recipient_last_name, address_line1, city, state, zip, country)
         values ($1, 'Mary', 'friend', 'Mary', 'Allen', '12 Oak St', 'Austin', 'TX', '73301', 'US') returning id`
      : "insert into public.people (user_id, name, relationship) values ($1, 'Mary', 'friend') returning id";
    return (await pg.query(sql, [userId])).rows[0].id;
  }

  /** A round awaiting approval with one pick per price, each saved at the flat 8% with Zinc's $1.00 fee in its total. */
  async function round(userId: string, personId: string, budgetCents: number | null, prices: number[]): Promise<{ roundId: string; ideaIds: string[] }> {
    const occasion = await pg.query("insert into concierge.occasions (user_id, person_id, kind) values ($1, $2, 'christmas') returning id", [userId, personId]);
    const r = await pg.query(
      `insert into concierge.gift_rounds (user_id, person_id, occasion_id, occasion_year, occasion_date, ship_by_deadline, budget_cents, status, next_action_at, heads_up_on)
       values ($1, $2, $3, 2030, current_date + 37, current_date + 30, $4, 'awaiting_approval', now() + interval '1 day', current_date) returning id`,
      [userId, personId, occasion.rows[0].id, budgetCents],
    );
    const ideaIds: string[] = [];
    for (const [n, price] of prices.entries()) {
      const tax = Math.round((price * 8) / 100);
      const idea = await pg.query(
        `insert into concierge.gift_ideas (user_id, round_id, person_id, title, product_url, price_cents, est_shipping_cents, est_tax_cents, goods_cents, est_total_cents,
                                           handling_days_max, delivery_days_min, delivery_days_max, rank, source)
         values ($1, $2, $3, 'Gift', 'https://shop.test/p', $4, 0, $5, $6, $7, 2, 3, 5, $8, 'generated') returning id`,
        [userId, r.rows[0].id, personId, price, tax, price + tax, price + tax + 100, n + 1],
      );
      ideaIds.push(idea.rows[0].id);
    }
    return { roundId: r.rows[0].id, ideaIds };
  }

  async function quote(userId: string, roundId: string, ideaIds: string[], shipTo: ApproveInput["shipTo"]): Promise<RoundQuote> {
    const q = await quoteRound(deps(), { userId, roundId, ideaIds, shipTo: shipTo ?? { kind: "recipient" } });
    if (typeof q === "string") throw new Error(`quote refused: ${q}`);
    return q;
  }

  const orders = async (roundId: string) =>
    (await pg.query("select idea_id, status, max_price_cents, max_charge_cents from concierge.orders where round_id = $1 order by created_at, id", [roundId])).rows;
  const idea = async (id: string) =>
    (await pg.query("select status, est_tax_cents, goods_cents, est_total_cents from concierge.gift_ideas where id = $1", [id])).rows[0];
  const setTexas = (bps: number) => pg.query("update concierge.sales_tax_rates set combined_rate_bps = $1 where state_code = 'TX'", [bps]);

  /** The real database, running `before` just ahead of approve_round. */
  function beforeApprove(before: () => Promise<void>): PurchaseDeps["db"] {
    const real = deps().db;
    return new Proxy(real, {
      get(target, prop, receiver) {
        if (prop !== "schema") return Reflect.get(target, prop, receiver);
        return (schema: "concierge") => {
          const sc = target.schema(schema);
          return new Proxy(sc, {
            get(t, p, rr) {
              if (p !== "rpc") return Reflect.get(t, p, rr);
              return async (fn: string, args: Record<string, unknown>) => {
                if (fn === "approve_round") await before();
                return (t.rpc as (f: string, a: unknown) => unknown).call(t, fn, args);
              };
            },
          });
        };
      },
    });
  }

  // ─── the card buyer ───────────────────────────────────────────────────────

  it("AC-9h, AC-11: a typed New York address buys at the quote shown: cap, card hold and the idea's totals at 9.54%", async () => {
    const u = await newUser("connect");
    const p = await person(u);
    const { roundId, ideaIds } = await round(u, p, null, [5000, 5000]);
    const shipTo = { kind: "recipient" as const, address: NY };
    const q = await quote(u, roundId, [ideaIds[0]], shipTo);
    expect(q).toMatchObject({ totalCents: 5821, neverMoreThanCents: 5821, taxSource: "state" });

    expect(await approveAndBuy({ userId: u, roundId, ideaIds: [ideaIds[0]], shipTo, shownMaxCents: q.neverMoreThanCents! }, deps())).toMatchObject({ ok: true });

    // Placed, and placing kept the cap approval saved.
    const [o] = await orders(roundId);
    expect(o).toMatchObject({ idea_id: ideaIds[0], status: "placing", max_price_cents: q.capGoodsCents, max_charge_cents: q.neverMoreThanCents });
    expect(zinc.posts).toHaveLength(1);
    expect(zinc.posts[0].maxPrice).toBe(q.capGoodsCents);
    expect(await idea(ideaIds[0])).toEqual({ status: "selected", est_tax_cents: 477, goods_cents: 5477, est_total_cents: 5577 });
    // The address was saved on the person, so their other open idea re-prices at New York's rate.
    expect(await idea(ideaIds[1])).toEqual({ status: "proposed", est_tax_cents: 477, goods_cents: 5477, est_total_cents: 5577 });
    expect(events("order.approved")).toEqual([expect.objectContaining({ round_id: roundId, user_id: u, tax_source: "state" })]);
    // Ids and the rate's source only: no state, ZIP or street (E6).
    expect(JSON.stringify(log.mock.calls)).not.toMatch(/12207|Albany|Main St|"NY"/);
  });

  it("AC-9f: Louisiana puts a $90.00 pick over the $102.00 budget; unconfirmed it asks first and nothing is ordered", async () => {
    const u = await newUser("connect");
    const p = await person(u);
    const { roundId, ideaIds } = await round(u, p, 10200, [9000]);
    const shipTo = { kind: "recipient" as const, address: LA };
    const q = await quote(u, roundId, ideaIds, shipTo);
    expect(q).toMatchObject({ totalCents: 10481, fit: "over" });

    expect(await approveAndBuy({ userId: u, roundId, ideaIds, shipTo, shownMaxCents: q.neverMoreThanCents! }, deps())).toEqual({ ok: false, error: "needs_confirmation" });
    expect(await orders(roundId)).toEqual([]);
    expect(await idea(ideaIds[0])).toMatchObject({ status: "proposed", est_tax_cents: 720 });

    // Confirmed, it buys at Louisiana's figures.
    expect(await approveAndBuy({ userId: u, roundId, ideaIds, shipTo, shownMaxCents: q.neverMoreThanCents!, overBudgetConfirmed: true }, deps())).toMatchObject({ ok: true });
    expect(await orders(roundId)).toEqual([expect.objectContaining({ max_price_cents: q.capGoodsCents, max_charge_cents: q.neverMoreThanCents })]);
    expect(await idea(ideaIds[0])).toEqual({ status: "selected", est_tax_cents: 1002, goods_cents: 10002, est_total_cents: 10102 });
  });

  it("AC-11b: Texas's rate raised after the quote refuses price_changed with the higher figure; lowered, it buys at the lower cap", async () => {
    const u = await newUser("connect");
    const p = await person(u, true);
    const { roundId, ideaIds } = await round(u, p, null, [5000]);
    const shown = await quote(u, roundId, ideaIds, { kind: "recipient" });
    expect(shown.picks[0].taxCents).toBe(460);

    try {
      await setTexas(900);
      const higher = await quote(u, roundId, ideaIds, { kind: "recipient" });
      expect(higher.neverMoreThanCents!).toBeGreaterThan(shown.neverMoreThanCents!);
      expect(await approveAndBuy({ userId: u, roundId, ideaIds, shownMaxCents: shown.neverMoreThanCents! }, deps())).toEqual({
        ok: false,
        error: "price_changed",
        neverMoreThanCents: higher.neverMoreThanCents,
      });
      expect(await orders(roundId)).toEqual([]);
      expect(await idea(ideaIds[0])).toMatchObject({ status: "proposed", est_tax_cents: 400 });

      await setTexas(700);
      const lower = await quote(u, roundId, ideaIds, { kind: "recipient" });
      expect(lower.neverMoreThanCents!).toBeLessThan(shown.neverMoreThanCents!);
      expect(await approveAndBuy({ userId: u, roundId, ideaIds, shownMaxCents: shown.neverMoreThanCents! }, deps())).toMatchObject({ ok: true });
      expect(await orders(roundId)).toEqual([expect.objectContaining({ max_price_cents: lower.capGoodsCents, max_charge_cents: lower.neverMoreThanCents })]);
      expect(await idea(ideaIds[0])).toEqual({ status: "selected", est_tax_cents: 400, goods_cents: 5400, est_total_cents: 5500 });
    } finally {
      await setTexas(texasWas);
    }
  });

  it("AC-21: an idea changed between the pricing and approve_round is refused as bad totals and answered price_changed, never thrown", async () => {
    const u = await newUser("connect");
    const p = await person(u, true);
    const { roundId, ideaIds } = await round(u, p, null, [5000]);
    const q = await quote(u, roundId, ideaIds, { kind: "recipient" });
    // The fee inside the idea's total moves under the quote.
    const change = async () => {
      await pg.query("update concierge.gift_ideas set est_total_cents = est_total_cents + 50 where id = $1", [ideaIds[0]]);
    };

    const result = await approveAndBuy({ userId: u, roundId, ideaIds, shownMaxCents: q.neverMoreThanCents! }, deps(beforeApprove(change)));
    expect(result).toEqual({ ok: false, error: "price_changed" });
    expect(await orders(roundId)).toEqual([]);
    expect(await idea(ideaIds[0])).toEqual({ status: "proposed", est_tax_cents: 400, goods_cents: 5400, est_total_cents: 5550 });
    expect(events("order.approve_refused")).toEqual([expect.objectContaining({ round_id: roundId, reason: "bad totals" })]);
  });

  it("an idea whose goods isn't price + shipping + tax quotes and then buys, keeping the fee as total less goods", async () => {
    const u = await newUser("connect");
    const p = await person(u);
    const { roundId, ideaIds } = await round(u, p, null, [5000]);
    // As a fix-page re-buy can leave it: goods 5450 against a $50.00 price and $4.00 tax, fee 150 in the 5600 total.
    await pg.query("update concierge.gift_ideas set goods_cents = 5450, est_total_cents = 5600 where id = $1", [ideaIds[0]]);
    const shipTo = { kind: "recipient" as const, address: NY };
    const q = await quote(u, roundId, ideaIds, shipTo);
    expect(q.picks[0]).toMatchObject({ taxCents: 477, goodsCents: 5477, estTotalCents: 5627 });

    expect(await approveAndBuy({ userId: u, roundId, ideaIds, shipTo, shownMaxCents: q.neverMoreThanCents! }, deps())).toMatchObject({ ok: true });
    expect(await orders(roundId)).toEqual([expect.objectContaining({ max_price_cents: q.capGoodsCents, max_charge_cents: q.neverMoreThanCents })]);
    expect(await idea(ideaIds[0])).toEqual({ status: "selected", est_tax_cents: 477, goods_cents: 5477, est_total_cents: 5627 });
  });

  it("with tax_by_address_enabled 0, a card buyer's approval still re-prices, at the flat 8%", async () => {
    const u = await newUser("connect");
    const p = await person(u, true);
    const { roundId, ideaIds } = await round(u, p, null, [5000]);
    await pg.query("update concierge.app_settings set value = '0' where key = 'tax_by_address_enabled'");
    const q = await quote(u, roundId, ideaIds, { kind: "recipient" });
    expect(q).toMatchObject({ totalCents: 5742, taxSource: "flat" });

    expect(await approveAndBuy({ userId: u, roundId, ideaIds, shownMaxCents: q.neverMoreThanCents! }, deps())).toMatchObject({ ok: true });
    expect(await orders(roundId)).toEqual([expect.objectContaining({ max_price_cents: q.capGoodsCents, max_charge_cents: 5742 })]);
    expect(await idea(ideaIds[0])).toEqual({ status: "selected", est_tax_cents: 400, goods_cents: 5400, est_total_cents: 5500 });
    expect(events("order.approved")).toEqual([expect.objectContaining({ round_id: roundId, tax_source: "flat" })]);
  });

  // ─── the wallet buyer ─────────────────────────────────────────────────────

  it("AC-9w: a wallet buyer typing a New York address buys at the saved $55.00, and the idea's totals stay at 8%", async () => {
    const u = await newUser("zinc_wallet");
    const p = await person(u);
    const { roundId, ideaIds } = await round(u, p, null, [5000, 5000]);

    expect(await approveAndBuy({ userId: u, roundId, ideaIds: [ideaIds[0]], shipTo: { kind: "recipient", address: NY } }, deps())).toMatchObject({ ok: true });
    // The cap from the saved $55.00: with no budget it's that total less the wallet fee (New York's would be $54.77).
    expect(await orders(roundId)).toEqual([expect.objectContaining({ idea_id: ideaIds[0], max_price_cents: 5400, max_charge_cents: null })]);
    expect(await idea(ideaIds[0])).toEqual({ status: "selected", est_tax_cents: 400, goods_cents: 5400, est_total_cents: 5500 });
  });
});
