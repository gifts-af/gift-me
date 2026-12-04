// Settings > Paying for gifts > Payments, on the real local database (E5): the buyer's card orders,
// newest first, with what each was charged. Only the buyer's own orders, never another account's.
// Skipped when the stack isn't running.
import { randomUUID } from "node:crypto";
import { createClient } from "@supabase/supabase-js";
import { Client } from "pg";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { Database } from "@gifts-af/core";
import { LOCAL_DB, localStack } from "../../../test/local-db";

vi.mock("server-only", () => ({}));
const { cardPayment, cardPayments } = await import("../stripe/payments");

const stack = await localStack({ api: true });

describe.skipIf(stack === null)("cardPayments (real local database)", () => {
  const s = stack?.supabase;
  const db = () => createClient<Database>(s!.url, s!.serviceRoleKey, { auth: { persistSession: false, autoRefreshToken: false } });
  const users: string[] = [];
  let pg: Client;

  beforeAll(async () => {
    pg = new Client({ connectionString: LOCAL_DB });
    await pg.connect();
  });
  afterAll(async () => {
    if (users.length) await pg.query("delete from auth.users where id = any($1::uuid[])", [users]);
    await pg.end();
  });

  async function newUser(): Promise<string> {
    const id = randomUUID();
    users.push(id);
    await pg.query(
      `insert into auth.users (id, instance_id, aud, role, email, raw_user_meta_data, created_at, updated_at)
       values ($1, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', $2, '{}', now(), now())`,
      [id, `payments-${id}@example.com`],
    );
    await pg.query("insert into concierge.accounts (user_id, funding_mode, paid_features) values ($1, 'connect', true)", [id]);
    return id;
  }

  /** A round for `name` with one idea, and one order on it. */
  async function order(
    userId: string,
    o: { name?: string; title?: string; status: string; funding?: "connect" | "zinc_wallet"; failure?: string; created?: string; charged?: number; goods?: number; refund?: number },
  ) {
    const person = await pg.query("insert into public.people (user_id, name, relationship) values ($1, $2, 'friend') returning id", [userId, o.name ?? "Jenn"]);
    const personId = person.rows[0].id as string;
    const occasion = await pg.query("insert into concierge.occasions (user_id, person_id, kind) values ($1, $2, 'christmas') returning id", [userId, personId]);
    const round = await pg.query(
      `insert into concierge.gift_rounds (user_id, person_id, occasion_id, occasion_year, occasion_date, ship_by_deadline, status)
       values ($1, $2, $3, 2030, '2030-12-25', '2030-12-15', 'awaiting_approval') returning id`,
      [userId, personId, occasion.rows[0].id],
    );
    const roundId = round.rows[0].id as string;
    const idea = await pg.query(
      `insert into concierge.gift_ideas (user_id, round_id, person_id, title, product_url, price_cents, est_total_cents, goods_cents, handling_days_max, delivery_days_min, delivery_days_max, rank, source, status)
       values ($1, $2, $3, $4, 'https://shop.test/p', 1000, 1100, 1000, 2, 3, 5, 1, 'generated', 'selected') returning id`,
      [userId, roundId, personId, o.title ?? "Cake tester"],
    );
    const card = (o.funding ?? "connect") === "connect";
    const row = await pg.query(
      `insert into concierge.orders (user_id, round_id, idea_id, funding_mode, max_price_cents, fee_cents, status, failure_type, ship_to, ship_city, ship_state,
                                     margin_cents, zinc_fee_cents, card_fee_bps, card_fee_fixed_cents, max_charge_cents, payment_method_id,
                                     subtotal_cents, shipping_cents, tax_cents, total_cents, final_charge_cents, refund_cents, created_at, placed_at)
       values ($1, $2, $3, $4, 1200, 233, $5, $6, 'recipient', 'Dayton', 'OH',
               $7, $8, $9, $10, $11, $12, $13, 0, $14, $15, $16, $17, $18, $19)
       returning id`,
      [
        userId, roundId, idea.rows[0].id, card ? "connect" : "zinc_wallet", o.status, o.failure ?? null,
        card ? 50 : null, card ? 100 : null, card ? 290 : null, card ? 30 : null, card ? 1500 : null, card ? "pm_test" : null,
        o.goods === undefined ? null : o.goods - 60, o.goods === undefined ? null : 60, o.goods ?? null, o.charged ?? null, o.refund ?? null,
        o.created ?? new Date().toISOString(), o.charged === undefined ? null : (o.created ?? new Date().toISOString()),
      ],
    );
    return { orderId: row.rows[0].id as string, roundId };
  }

  it("lists the buyer's card orders newest first, with the gift, who it's for and what was charged", async () => {
    const me = await newUser();
    const failed = await order(me, { status: "failed", failure: "failed", created: "2026-12-01T15:00:00Z" });
    const placed = await order(me, { status: "placed", created: "2026-12-03T15:00:00Z", goods: 1100, charged: 1333 });
    await order(me, { status: "placed", funding: "zinc_wallet", title: "Wallet gift" });
    await pg.query("update concierge.orders set fee_part_ai_cents = 30, fee_part_running_cents = 20 where id = $1", [placed.orderId]);

    const rows = await cardPayments(db(), me);
    expect(rows.map((r) => r.id)).toEqual([placed.orderId, failed.orderId]);
    expect(rows[0]).toMatchObject({
      roundId: placed.roundId,
      title: "Cake tester",
      personName: "Jenn",
      status: "placed",
      goodsCents: 1100,
      subtotalCents: 1040,
      shippingCents: 0,
      taxCents: 60,
      chargedCents: 1333,
      maxChargeCents: 1500,
      fees: { marginCents: 50, zincFeeCents: 100, cardFeeBps: 290, cardFeeFixedCents: 30 },
      feeParts: { aiCents: 30, runningCents: 20 },
    });
    // Its 50-cent margin isn't today's parts added up, so they aren't known.
    expect(rows[1]).toMatchObject({ status: "failed", failureType: "failed", chargedCents: null, feeParts: null });
  });

  it("never shows another account's orders, in the list or as a receipt", async () => {
    const [me, them] = [await newUser(), await newUser()];
    const theirs = await order(them, { status: "placed", name: "Secret", goods: 1100, charged: 1333 });
    const mine = await order(me, { status: "delivered", goods: 1100, charged: 1333 });

    expect((await cardPayments(db(), me)).map((r) => r.id)).toEqual([mine.orderId]);
    expect(await cardPayment(db(), me, theirs.orderId)).toBeNull();
    expect((await cardPayment(db(), them, theirs.orderId))?.personName).toBe("Secret");
    expect((await cardPayment(db(), me, mine.orderId))?.id).toBe(mine.orderId);
  });

  it("a receipt is null for a wallet order or an id that isn't one", async () => {
    const me = await newUser();
    const wallet = await order(me, { status: "placed", funding: "zinc_wallet" });
    expect(await cardPayment(db(), me, wallet.orderId)).toBeNull();
    expect(await cardPayment(db(), me, "not-an-id")).toBeNull();
  });

  it("none at all is an empty list", async () => {
    expect(await cardPayments(db(), await newUser())).toEqual([]);
  });

  it("keeps the refund", async () => {
    const me = await newUser();
    await order(me, { status: "failed", failure: "store_cancelled", goods: 1100, charged: 1333, refund: 1333 });
    expect((await cardPayments(db(), me))[0]).toMatchObject({ failureType: "store_cancelled", chargedCents: 1333, refundCents: 1333 });
  });
});
