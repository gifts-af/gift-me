// The fix page's re-quote prices tax at the address the re-buy will ship to, on the real local
// database (E5); only Zinc is faked. A failed gift that went to the person re-reads their address
// now; one that went to the buyer or another address keeps its saved snapshot. What "Check
// today's price" shows is what Buy checks, so Buy refuses a figure worked out at any other rate.
import { randomUUID } from "node:crypto";
import { createClient } from "@supabase/supabase-js";
import { Client } from "pg";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { chargeCents, goodsCapCents, type Database, type FeeInputs } from "@gifts-af/core";
import { LOCAL_DB, localStack } from "../../../test/local-db";
import type { RecordCost } from "../costs/record";
import { approveAndBuy, type ShipTo } from "../purchase/approve";
import { quoteFailedOrder, replaceFailedOrder, type QuoteDeps } from "../purchase/replace";
import type { PurchaseDeps } from "../purchase/store";
import { FakeZinc } from "./fake-zinc";

const stack = await localStack({ api: true });
const supabase = stack?.supabase ?? null;
const APP_KEY = "zn_app_lookup";
const SWITCHES = ["zinc_ordering_enabled", "connect_enabled", "tax_by_address_enabled"];
/** The price Zinc reports today, with free shipping. */
const TODAY = 5000;

describe.skipIf(!stack)("the fix page re-quotes at the re-buy's destination (real local database, fake Zinc)", () => {
  let pg: Client;
  const users: string[] = [];
  let zinc: FakeZinc;
  let was: { key: string; value: string }[];
  let F: FeeInputs;
  let flatBps: number;
  const advanceRound = vi.fn<(roundId: string) => Promise<unknown>>(async () => "advanced");
  const recordCost = vi.fn<RecordCost>(async () => {});

  beforeAll(async () => {
    pg = new Client({ connectionString: LOCAL_DB });
    await pg.connect();
    was = (await pg.query("select key, value::text from concierge.app_settings where key = any($1)", [SWITCHES])).rows;
    const n = async (key: string) => Number((await pg.query("select concierge.setting_int($1) as v", [key])).rows[0].v);
    F = {
      marginCents: (await n("fee_part_ai_cents")) + (await n("fee_part_running_cents")),
      zincFeeCents: await n("zinc_fee_cents"),
      cardFeeBps: await n("card_fee_bps"),
      cardFeeFixedCents: await n("card_fee_fixed_cents"),
    };
    flatBps = (await n("idea_tax_estimate_pct")) * 100;
  });
  afterAll(async () => {
    for (const { key, value } of was) await pg.query("update concierge.app_settings set value = $1::jsonb where key = $2", [value, key]);
    if (users.length) await pg.query("delete from auth.users where id = any($1::uuid[])", [users]);
    await pg.end();
  });
  beforeEach(async () => {
    await pg.query("update concierge.app_settings set value = '1' where key = any($1)", [SWITCHES]);
    zinc = new FakeZinc((key) => key === APP_KEY);
  });

  const deps = (): PurchaseDeps & QuoteDeps => {
    const http = { base: "https://zinc.test", timeoutMs: 1000, fetch: zinc.fetch };
    return {
      db: createClient<Database>(supabase!.url, supabase!.serviceRoleKey, { auth: { persistSession: false } }),
      http,
      env: "test",
      webhookBaseUrl: "https://giftsaf.test",
      now: new Date(),
      settings: { feeCents: 100, marginPct: 10 },
      advanceRound,
      sleep: async () => {},
      clock: () => 0,
      lookup: { http, key: APP_KEY },
      recordCost,
    };
  };

  // ─── fixtures ─────────────────────────────────────────────────────────────

  type Place = { city: string; state: string; zip: string };
  const OREGON: Place = { city: "Portland", state: "OR", zip: "97201" };
  const LOUISIANA: Place = { city: "Baton Rouge", state: "LA", zip: "70801" };
  const TEXAS: Place = { city: "Austin", state: "TX", zip: "73301" };
  const OHIO: Place = { city: "Dayton", state: "OH", zip: "45402" };

  /** A card buyer with a saved card and no Zinc wallet, so a bought gift is held, not placed. */
  async function cardBuyer(): Promise<string> {
    const userId = randomUUID();
    users.push(userId);
    await pg.query(
      `insert into auth.users (id, instance_id, aud, role, email, raw_user_meta_data, created_at, updated_at)
       values ($1, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', $2, '{}', now(), now())`,
      [userId, `replace-tax-${userId}@example.com`],
    );
    await pg.query(
      `insert into concierge.accounts (user_id, paid_features, buyer_phone, funding_mode, stripe_customer_id, stripe_payment_method_id)
       values ($1, true, '5555550100', 'connect', $2, $3)`,
      [userId, `cus_test_${userId}`, `pm_test_1_${userId}`],
    );
    return userId;
  }

  type Failed = { roundId: string; personId: string; ideaId: string; productId: string; failedId: string };
  /**
   * A $40.00 gift saved at the flat rate, bought by card to `shipTo` (which saves it at that
   * destination's rate), then failed as a price rise.
   */
  async function priceRose(userId: string, home: Place, shipTo: ShipTo = { kind: "recipient" }): Promise<Failed> {
    const person = await pg.query(
      `insert into public.people (user_id, name, relationship, recipient_first_name, recipient_last_name, address_line1, city, state, zip, country)
       values ($1, 'Mary', 'friend', 'Mary', 'Allen', '12 Oak St', $2, $3, $4, 'US') returning id`,
      [userId, home.city, home.state, home.zip],
    );
    const personId = person.rows[0].id as string;
    const occasion = await pg.query("insert into concierge.occasions (user_id, person_id, kind) values ($1, $2, 'christmas') returning id", [userId, personId]);
    const round = await pg.query(
      `insert into concierge.gift_rounds (user_id, person_id, occasion_id, occasion_year, occasion_date, ship_by_deadline, budget_cents, status, next_action_at, heads_up_on)
       values ($1, $2, $3, 2030, current_date + 37, current_date + 30, 10000, 'awaiting_approval', now() + interval '1 day', current_date) returning id`,
      [userId, personId, occasion.rows[0].id],
    );
    const roundId = round.rows[0].id as string;
    const productId = `B${randomUUID().replace(/-/g, "").slice(0, 9).toUpperCase()}`;
    const tax = Math.floor((4000 * flatBps + 5000) / 10000);
    const idea = await pg.query(
      `insert into concierge.gift_ideas (user_id, round_id, title, product_url, retailer, retailer_product_id, offer_id, price_cents,
                                         est_shipping_cents, est_tax_cents, goods_cents, est_total_cents, handling_days_max, delivery_days_min, delivery_days_max, rank)
       values ($1, $2, 'Gift', 'https://shop.test/p/gift', 'amazon', $3, $4, 4000, 0, $5, $6, $7, 2, 3, 5, 1) returning id`,
      [userId, roundId, productId, `off_${productId}`, tax, 4000 + tax, 4000 + tax + 100],
    );
    const ideaId = idea.rows[0].id as string;
    expect(await approveAndBuy({ userId, roundId, ideaIds: [ideaId], shownMaxCents: 1_000_000, shipTo }, deps())).toMatchObject({ ok: true });
    const failedId = (await pg.query("select id from concierge.orders where round_id = $1 and status = 'held'", [roundId])).rows[0].id as string;
    await pg.query("select concierge.fail_order($1, 'price_up')", [failedId]);
    expect((await pg.query("select failure_type from concierge.orders where id = $1", [failedId])).rows[0].failure_type).toBe("price_up");
    zinc.catalog.set(`amazon:${productId}`, { priceCents: TODAY });
    return { roundId, personId, ideaId, productId, failedId };
  }

  /** The goods (price, shipping and tax) at today's price and `bps`, halves rounded up. */
  const goodsAt = (bps: number) => TODAY + Math.floor((TODAY * bps + 5000) / 10000);
  // The price plus the 10% margin, plus the fee at that price; the round's budget only ever lowers it.
  const most = (goods: number) => chargeCents(goodsCapCents(Math.min(10000, chargeCents(Math.floor((goods * 110) / 100), F)), F), F);
  const quote = (userId: string, f: Failed) => quoteFailedOrder({ userId, roundId: f.roundId, orderId: f.failedId }, deps());
  const buy = (userId: string, f: Failed, goods: number) =>
    replaceFailedOrder({ userId, roundId: f.roundId, failedOrderId: f.failedId, ideaId: f.ideaId, shownTotalCents: chargeCents(goods, F), shownMaxCents: most(goods) }, deps());
  const idea = async (id: string) => (await pg.query("select est_total_cents, goods_cents from concierge.gift_ideas where id = $1", [id])).rows[0];
  const offerCalls = () => zinc.calls.filter((c) => c.startsWith("GET /products/"));

  it("AC-13: a gift that went to the person re-quotes at their address now (Oregon, since moved to Louisiana: 10.13% plus the buffer)", async () => {
    const userId = await cardBuyer();
    const f = await priceRose(userId, OREGON);
    await pg.query("update public.people set city = $2, state = $3, zip = $4 where id = $1", [f.personId, LOUISIANA.city, LOUISIANA.state, LOUISIANA.zip]);

    const goods = goodsAt(1113);
    // The old figure is what the card approval saved: the gift priced at Oregon's 0% where it shipped.
    expect(await quote(userId, f)).toEqual({ oldCents: chargeCents(4000, F), newCents: chargeCents(goods, F), byCard: true });

    // Buy checks at the same rate: a figure worked out at the flat rate is too low.
    expect(await buy(userId, f, goodsAt(flatBps))).toEqual({ ok: false, error: "price_changed" });
    expect(await buy(userId, f, goods)).toMatchObject({ ok: true });
    expect(await idea(f.ideaId)).toEqual({ est_total_cents: goods + 100, goods_cents: goods });
    const fresh = (await pg.query("select max_charge_cents from concierge.orders where round_id = $1 and status = 'held'", [f.roundId])).rows[0];
    expect(fresh.max_charge_cents).toBe(most(goods));
  });

  it("AC-13: a gift that went to the buyer re-quotes at the order's saved Texas snapshot, not today's Settings address", async () => {
    const userId = await cardBuyer();
    await pg.query(
      `insert into public.account_addresses (user_id, recipient_first_name, recipient_last_name, address_line1, city, state, zip)
       values ($1, 'Bo', 'Buyer', '5 Home Rd', $2, $3, $4)`,
      [userId, TEXAS.city, TEXAS.state, TEXAS.zip],
    );
    const f = await priceRose(userId, OHIO, { kind: "buyer" });
    // Settings moves to Oregon afterwards; the re-buy still ships to the snapshot.
    await pg.query("update public.account_addresses set city = $2, state = $3, zip = $4 where user_id = $1", [userId, OREGON.city, OREGON.state, OREGON.zip]);

    const goods = goodsAt(920);
    expect(await quote(userId, f)).toMatchObject({ newCents: chargeCents(goods, F) });
    expect(await buy(userId, f, goodsAt(flatBps))).toEqual({ ok: false, error: "price_changed" });
    expect(await buy(userId, f, goods)).toMatchObject({ ok: true });
    expect(await idea(f.ideaId)).toEqual({ est_total_cents: goods + 100, goods_cents: goods });
    const fresh = (await pg.query("select ship_to from concierge.orders where round_id = $1 and status = 'held'", [f.roundId])).rows[0];
    expect(fresh.ship_to).toBe("buyer");
  });

  it("a person with no address left: the check is priced flat, and Buy says no_address without a paid lookup", async () => {
    const userId = await cardBuyer();
    const f = await priceRose(userId, TEXAS);
    await pg.query("update public.people set address_line1 = null, city = null, state = null, zip = null where id = $1", [f.personId]);

    const goods = goodsAt(flatBps);
    expect(await quote(userId, f)).toMatchObject({ newCents: chargeCents(goods, F) });
    zinc.calls = [];
    expect(await buy(userId, f, goods)).toEqual({ ok: false, error: "no_address" });
    expect(offerCalls()).toEqual([]);
    expect((await pg.query("select count(*)::int as n from concierge.orders where round_id = $1", [f.roundId])).rows[0].n).toBe(1);
  });
});
