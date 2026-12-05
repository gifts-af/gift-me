// reprice_person_ideas on the real local database (E5): the figures the next reminder reads, and
// the race with an approval. The re-price is one UPDATE filtered on status = 'proposed', so an
// approval that marks an idea selected while the re-price waits on its row lock wins: Postgres
// re-checks the filter after the lock and skips the now-selected idea, and placing's cap re-check
// (min of saved cap and the cap re-worked from the idea's totals) never sees a changed total.
import { randomUUID } from "node:crypto";
import { createClient } from "@supabase/supabase-js";
import { Client } from "pg";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi, type MockInstance } from "vitest";
import { chargeCents, type Database, type FeeInputs } from "@gifts-af/core";
import { LOCAL_DB, localStack, ownStaleOrders } from "../../../test/local-db";
import { capsForPayer } from "../purchase/payer";
import { placeHeldForUser } from "../purchase/place";
import type { PurchaseDeps } from "../purchase/store";
import { createSupabaseRoundStore } from "../rounds/store";
import { connectKey } from "../zinc/orders";
import { FakeZinc } from "./fake-zinc";

vi.mock("server-only", () => ({}));

const stack = await localStack({ api: true });
const supabase = stack?.supabase ?? null;
const APP_KEY = `zn_test_app_${randomUUID()}`;
const SWITCHES = ["zinc_ordering_enabled", "connect_enabled", "tax_by_address_enabled"];
const MARGIN_PCT = 10;

describe.skipIf(!stack)("re-pricing a person's open ideas (real local database)", () => {
  let pg: Client;
  const users: string[] = [];
  let was: { key: string; value: string }[];
  let fees: FeeInputs;
  let zinc: FakeZinc;
  let log: MockInstance<typeof console.log>;

  beforeAll(async () => {
    pg = new Client({ connectionString: LOCAL_DB });
    await pg.connect();
    was = (await pg.query("select key, value::text from concierge.app_settings where key = any($1)", [SWITCHES])).rows;
    await pg.query("update concierge.app_settings set value = '1' where key = any($1)", [SWITCHES]);
    const n = async (key: string) => Number((await pg.query("select concierge.setting_int($1) as v", [key])).rows[0].v);
    fees = {
      marginCents: (await n("fee_part_ai_cents")) + (await n("fee_part_running_cents")),
      zincFeeCents: await n("zinc_fee_cents"),
      cardFeeBps: await n("card_fee_bps"),
      cardFeeFixedCents: await n("card_fee_fixed_cents"),
    };
  });
  afterAll(async () => {
    for (const { key, value } of was) await pg.query("update concierge.app_settings set value = $1::jsonb where key = $2", [value, key]);
    if (users.length) await pg.query("delete from auth.users where id = any($1::uuid[])", [users]);
    await pg.end();
  });
  beforeEach(() => {
    zinc = new FakeZinc((key) => key === APP_KEY);
    log = vi.spyOn(console, "log").mockImplementation(() => {});
  });
  afterEach(() => log.mockRestore());

  const db = () => ownStaleOrders(createClient<Database>(supabase!.url, supabase!.serviceRoleKey, { auth: { persistSession: false } }), users);
  const deps = (): PurchaseDeps => ({
    db: db(),
    http: { base: "https://zinc.test", timeoutMs: 1000, fetch: zinc.fetch },
    env: "test",
    now: new Date(),
    settings: { marginPct: MARGIN_PCT },
    advanceRound: async () => "advanced",
    sleep: async () => {},
    clock: () => 0,
    connectKey: connectKey(APP_KEY),
  });

  // ─── fixtures ─────────────────────────────────────────────────────────────

  async function cardBuyer(): Promise<string> {
    const id = randomUUID();
    users.push(id);
    await pg.query(
      `insert into auth.users (id, instance_id, aud, role, email, raw_user_meta_data, created_at, updated_at)
       values ($1, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', $2, '{}', now(), now())`,
      [id, `reprice-${id}@example.com`],
    );
    await pg.query(
      `insert into concierge.accounts (user_id, paid_features, buyer_phone, funding_mode, stripe_customer_id, stripe_payment_method_id, over_budget_pct)
       values ($1, true, '5555550100', 'connect', $2, $3, 20)`,
      [id, `cus_${id}`, `pm_${id}`],
    );
    return id;
  }

  /** A round for a person with an Ohio address, its ideas saved at the flat 8%; each total is the goods alone (planning 72). */
  async function round(userId: string, budgetCents: number, prices: number[]) {
    const person = await pg.query(
      `insert into public.people (user_id, name, relationship, recipient_first_name, recipient_last_name, address_line1, city, state, zip, country)
       values ($1, 'Mary', 'friend', 'Mary', 'Allen', '12 Oak St', 'Dayton', 'OH', '45402', 'US') returning id`,
      [userId],
    );
    const personId = person.rows[0].id as string;
    const occasion = await pg.query("insert into concierge.occasions (user_id, person_id, kind) values ($1, $2, 'christmas') returning id", [userId, personId]);
    const r = await pg.query(
      `insert into concierge.gift_rounds (user_id, person_id, occasion_id, occasion_year, occasion_date, ship_by_deadline, budget_cents, status, next_action_at, heads_up_on)
       values ($1, $2, $3, 2030, current_date + 37, current_date + 30, $4, 'awaiting_approval', now() + interval '1 day', current_date) returning id`,
      [userId, personId, occasion.rows[0].id, budgetCents],
    );
    const roundId = r.rows[0].id as string;
    const ideaIds: string[] = [];
    for (const [i, price] of prices.entries()) {
      const tax = Math.floor((price * 800 + 5000) / 10000);
      const idea = await pg.query(
        `insert into concierge.gift_ideas (user_id, round_id, title, product_url, price_cents, est_shipping_cents, est_tax_cents, goods_cents, est_total_cents,
                                           handling_days_max, delivery_days_min, delivery_days_max, rank, source)
         values ($1, $2, 'Gift', 'https://shop.test/pending', $3, 0, $4, $5, $6, 2, 3, 5, $7, 'generated') returning id`,
        [userId, roundId, price, tax, price + tax, price + tax, i + 1],
      );
      const id = idea.rows[0].id as string;
      await pg.query("update concierge.gift_ideas set product_url = $2 where id = $1", [id, `https://shop.test/p/${id}`]);
      ideaIds.push(id);
    }
    return { personId, roundId, ideaIds };
  }

  const reprice = async (c: Client, userId: string, personId: string, rateBps: number) =>
    Number((await c.query("select concierge.reprice_person_ideas($1, $2, $3) as n", [userId, personId, rateBps])).rows[0].n);
  const totals = async (ideaId: string) =>
    (await pg.query("select status, est_tax_cents, goods_cents, est_total_cents from concierge.gift_ideas where id = $1", [ideaId])).rows[0];

  // ─── AC-10: the next reminder reads the re-priced figures ────────────────────

  it("AC-10: a card buyer's $90.00 idea re-priced at 10.03% is over a $102.00 budget, and the next reminder shows $99.03", async () => {
    const u = await cardBuyer();
    const r = await round(u, 10200, [9000]);
    const since = (await pg.query("select now() as t")).rows[0].t as Date;
    const before = await createSupabaseRoundStore(db()).roundContext(r.roundId);
    expect(before.ideas).toEqual([expect.objectContaining({ id: r.ideaIds[0], totalCents: 9720, overBudget: false })]);

    expect(await reprice(pg, u, r.personId, 1003)).toBe(1);

    // Judged on the whole charge: $99.03 of goods plus the GiftsAF fee is over $102.00.
    expect(await totals(r.ideaIds[0])).toEqual({ status: "proposed", est_tax_cents: 903, goods_cents: 9903, est_total_cents: 9903 });
    const after = await createSupabaseRoundStore(db()).roundContext(r.roundId);
    expect(after.ideas).toEqual([expect.objectContaining({ id: r.ideaIds[0], totalCents: 9903, overBudget: true })]);
    // Nothing was looked up or charged for it.
    expect(zinc.requests).toEqual([]);
    expect(Number((await pg.query("select count(*) as n from concierge.cost_events where created_at >= $1", [since])).rows[0].n)).toBe(0);
  });

  // ─── AC-19: an approval committing while the re-price runs ───────────────────

  it("AC-19: the re-price waits on the approval's row lock, then skips the selected idea; placing keeps the saved cap", async () => {
    const u = await cardBuyer();
    const r = await round(u, 10000, [5000, 5000]);
    const [picked, other] = r.ideaIds;

    // The pick re-priced at New York with the buffer (9.54%): tax 477, goods and total 5477.
    const pick = { est_tax_cents: 477, goods_cents: 5477, est_total_cents: 5477 };
    const caps = capsForPayer({ budget_cents: 10000 }, [chargeCents(pick.goods_cents, fees)], { over_budget_pct: 20 }, false, { fees }, MARGIN_PCT, 0);
    if (typeof caps === "string") throw new Error(`caps refused: ${caps}`);
    const lock = (await pg.query("update concierge.gift_rounds set locked_until = now() + interval '5 minutes' where id = $1 returning locked_until::text as l", [r.roundId])).rows[0]
      .l as string;
    const order = {
      idea_id: picked,
      max_price_cents: caps.caps[0],
      margin_cents: fees.marginCents,
      zinc_fee_cents: fees.zincFeeCents,
      card_fee_bps: fees.cardFeeBps,
      card_fee_fixed_cents: fees.cardFeeFixedCents,
      gift_message: null,
      ship_to: "recipient",
      address_source: "own",
      address_owner_id: null,
      address: { recipient_first_name: "Mary", recipient_last_name: "Allen", address_line1: "12 Oak St", address_line2: null, city: "Dayton", state: "OH", zip: "45402", country: "US", phone: null },
      ...pick,
    };

    const a = new Client({ connectionString: LOCAL_DB });
    const b = new Client({ connectionString: LOCAL_DB });
    await a.connect();
    await b.connect();
    try {
      // A: the approval, holding the picked idea's row lock, not yet committed.
      await a.query("begin");
      await a.query("select id from concierge.approve_round($1, $2, $3::timestamptz, $4::jsonb)", [r.roundId, u, lock, JSON.stringify([order])]);

      // B: an address save's re-price of the same person, at a much lower rate (1%).
      const bPid = (await b.query("select pg_backend_pid() as pid")).rows[0].pid as number;
      const repriced = reprice(b, u, r.personId, 100);
      let waiting = false;
      for (let i = 0; i < 100 && !waiting; i++) {
        waiting = (await pg.query("select wait_event_type = 'Lock' as w from pg_stat_activity where pid = $1", [bPid])).rows[0]?.w === true;
        if (!waiting) await new Promise((resolve) => setTimeout(resolve, 20));
      }
      expect(waiting).toBe(true);

      await a.query("commit");
      // Only the round's other idea is still proposed once the lock is released.
      expect(await repriced).toBe(1);
    } finally {
      await a.end();
      await b.end();
    }

    expect(await totals(picked)).toEqual({ status: "selected", ...pick });
    expect(await totals(other)).toEqual({ status: "proposed", est_tax_cents: 50, goods_cents: 5050, est_total_cents: 5050 });

    const saved = (await pg.query("select max_price_cents, max_charge_cents from concierge.orders where idea_id = $1", [picked])).rows[0];
    expect(saved).toEqual({ max_price_cents: caps.caps[0], max_charge_cents: caps.maxCharges![0] });

    // The approval's caller releases the round's lease when it's done, as approveAndBuy does.
    await pg.query("update concierge.gift_rounds set locked_until = null where id = $1", [r.roundId]);
    // Placing re-checks the cap from the idea's totals: they're the approved ones, so it isn't lowered.
    await placeHeldForUser(u, deps());
    expect(zinc.posts).toHaveLength(1);
    expect(zinc.posts[0].maxPrice).toBe(caps.caps[0]);
    expect((await pg.query("select status, max_price_cents, max_charge_cents from concierge.orders where idea_id = $1", [picked])).rows[0]).toEqual({
      status: "placing",
      ...saved,
    });
  });
});
