// How a Zinc order event settles a card order (ALL-32 Task 5, AC-13, AC-14, AC-26), through the
// app's webhook, the only one since the wallet went (planning 72). zinc-app-webhook-db.test.ts
// covers the signature, Zinc's charge, card declines and unknown orders; this file covers the
// failure types, the round and the buyer's email, and events that stop early. Our own database is
// real (local Supabase, E5); only Zinc is faked. Skipped when the local database isn't running.
import { createHmac, randomUUID } from "node:crypto";
import { createClient } from "@supabase/supabase-js";
import { Client } from "pg";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi, type MockInstance } from "vitest";
import type { Database } from "@gifts-af/core";
import { LOCAL_DB, localStack } from "../../../test/local-db";
import { handleAppZincWebhook } from "../zinc/events";
import { connectKey } from "../zinc/orders";
import { FakeZinc } from "./fake-zinc";

const stack = await localStack({ api: true });
const supabase = stack?.supabase ?? null;

const APP_KEY = `zn_test_app_${randomUUID()}`;
const APP_SECRET = `zn_whsec_app_${randomUUID()}`;
const LIST_GIFT_URL = "https://www.amazon.com/dp/B000000001";
const sign = (body: string) => createHmac("sha256", APP_SECRET).update(body).digest("hex");

describe.skipIf(!stack)("Zinc order events (real local database, fake Zinc)", () => {
  let pg: Client;
  const users: string[] = [];
  let zinc: FakeZinc;
  let log: MockInstance<typeof console.log>;
  const advanceRound = vi.fn<(roundId: string) => Promise<unknown>>(async () => "advanced");
  const orderPlaced = vi.fn<(roundId: string) => Promise<unknown>>(async () => {});

  beforeAll(async () => {
    pg = new Client({ connectionString: LOCAL_DB });
    await pg.connect();
  });
  afterAll(async () => {
    if (users.length) await pg.query("delete from auth.users where id = any($1::uuid[])", [users]);
    await pg.end();
  });
  beforeEach(() => {
    zinc = new FakeZinc((key) => key === APP_KEY);
    advanceRound.mockClear();
    orderPlaced.mockClear();
    log = vi.spyOn(console, "log").mockImplementation(() => {});
  });
  afterEach(() => log.mockRestore());

  const events = (name: string) =>
    log.mock.calls.map((c) => JSON.parse(String(c[0])) as Record<string, unknown>).filter((e) => e.event === name);

  const deps = () => ({
    db: createClient<Database>(supabase!.url, supabase!.serviceRoleKey, { auth: { persistSession: false } }),
    http: { base: "https://zinc.test", timeoutMs: 1000, fetch: zinc.fetch },
    env: "test" as const,
    now: new Date(),
    advanceRound,
    orderPlaced,
    // These events read no tracking setting; zinc-tracking-events.test.ts covers those.
    setting: async (key: string): Promise<number> => {
      throw new Error(`Unexpected setting ${key}.`);
    },
    secret: APP_SECRET,
    connectKey: connectKey(APP_KEY),
  });
  const send = (body: string) => handleAppZincWebhook(body, sign(body), deps());

  /** A buyer with a saved card. */
  async function newBuyer(): Promise<string> {
    const userId = randomUUID();
    users.push(userId);
    await pg.query(
      `insert into auth.users (id, instance_id, aud, role, email, raw_user_meta_data, created_at, updated_at)
       values ($1, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', $2, '{}', now(), now())`,
      [userId, `events-${userId}@example.com`],
    );
    await pg.query(
      `insert into concierge.accounts (user_id, paid_features, buyer_phone, funding_mode, stripe_customer_id, stripe_payment_method_id)
       values ($1, true, '5555550100', 'connect', $2, $3)`,
      [userId, `cus_${userId}`, `pm_${userId}`],
    );
    return userId;
  }

  /** One card order placing at Zinc, for $22.59 of goods (most it can charge $25.64). */
  async function newOrder(o: { providerOrderId?: string | null; listItemId?: string } = {}): Promise<{ orderId: string; roundId: string; userId: string }> {
    const userId = await newBuyer();
    const person = await pg.query("insert into public.people (user_id, name, relationship) values ($1, 'P', 'friend') returning id", [userId]);
    const occasion = await pg.query("insert into concierge.occasions (user_id, person_id, kind) values ($1, $2, 'christmas') returning id", [userId, person.rows[0].id]);
    const round = await pg.query(
      `insert into concierge.gift_rounds (user_id, person_id, occasion_id, occasion_year, occasion_date, ship_by_deadline, budget_cents, status, next_action_at)
       values ($1, $2, $3, 2030, current_date + 37, current_date + 30, 5000, 'ordered', now()) returning id`,
      [userId, person.rows[0].id, occasion.rows[0].id],
    );
    const idea = await pg.query(
      `insert into concierge.gift_ideas (user_id, round_id, title, price_cents, est_total_cents, goods_cents, rank, source, list_item_id, product_url)
       values ($1, $2, 'Mug', 2100, 2359, 2259, 1, $3, $4, $5) returning id`,
      [userId, round.rows[0].id, o.listItemId ? "list" : "generated", o.listItemId ?? null, o.listItemId ? LIST_GIFT_URL : null],
    );
    const order = await pg.query(
      `insert into concierge.orders (user_id, round_id, idea_id, funding_mode, max_price_cents, fee_cents, status, provider_order_id, ship_to, ship_city, ship_state,
                                     margin_cents, zinc_fee_cents, card_fee_bps, card_fee_fixed_cents, max_charge_cents, payment_method_id)
       values ($1, $2, $3, 'connect', 2259, 305, 'placing', $4, 'recipient', 'Dayton', 'OH', 100, 100, 290, 30, 2564, $5) returning id`,
      [userId, round.rows[0].id, idea.rows[0].id, o.providerOrderId ?? null, `pm_${userId}`],
    );
    await pg.query(
      `insert into concierge.order_addresses (order_id, user_id, recipient_first_name, recipient_last_name, address_line1, city, state, zip, country)
       values ($1, $2, 'Mary', 'Allen', '12 Oak St', 'Dayton', 'OH', '45402', 'US')`,
      [order.rows[0].id, userId],
    );
    await pg.query("select concierge.reconcile_round($1)", [round.rows[0].id]);
    return { orderId: order.rows[0].id, roundId: round.rows[0].id, userId };
  }

  /** What Zinc has for the order: placed, with prices unless `prices` is false. */
  function zincPlaced(orderId: string, zincId: string, prices = true) {
    zinc.orders.set(orderId, {
      id: zincId,
      status: "order_placed",
      job_result: { success: true, ...(prices ? { price_components: { subtotal: 2100, shipping: 0, tax: 159, total: 2259 } } : {}) },
      connect: { state: "captured", final_charge: 2564 },
    });
  }

  /** A gift on someone's list, with a link: what a list buy's idea points at. */
  async function newListItem(): Promise<string> {
    const ownerId = randomUUID();
    users.push(ownerId);
    await pg.query(
      `insert into auth.users (id, instance_id, aud, role, email, raw_user_meta_data, created_at, updated_at)
       values ($1, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', $2, '{}', now(), now())`,
      [ownerId, `events-owner-${ownerId}@example.com`],
    );
    const list = await pg.query("insert into lists.lists (owner_id) values ($1) returning id", [ownerId]);
    const item = await pg.query(
      "insert into lists.list_items (list_id, position, name, price_cents, product_url) values ($1, 1, 'Mug', 2100, $2) returning id",
      [list.rows[0].id, LIST_GIFT_URL],
    );
    return item.rows[0].id;
  }

  it("order.failed product_unavailable on a list gift whose link the owner changed since marks nothing (T128)", async () => {
    const itemId = await newListItem();
    const zincId = randomUUID();
    await newOrder({ providerOrderId: zincId, listItemId: itemId });
    await pg.query("update lists.list_items set product_url = 'https://www.amazon.com/dp/B000000002' where id = $1", [itemId]);
    expect(await send(failedBody(zincId, "product_unavailable"))).toEqual({ status: 200 });
    expect(await unavailableAt(itemId)).toBeNull();
    expect(events("lists.item_unavailable")).toEqual([expect.objectContaining({ item_id: itemId, result: "changed" })]);
  });
  const unavailableAt = async (itemId: string) =>
    (await pg.query("select unavailable_at from lists.list_items where id = $1", [itemId])).rows[0].unavailable_at as Date | null;

  const orderRow = async (id: string) =>
    (
      await pg.query(
        "select status, failure_type, subtotal_cents, shipping_cents, tax_cents, total_cents, provider_order_id, updated_at::text as u from concierge.orders where id = $1",
        [id],
      )
    ).rows[0];
  const roundRow = async (id: string) =>
    (await pg.query("select status::text as status, attention_reason from concierge.gift_rounds where id = $1", [id])).rows[0];

  const placedBody = (zincId: string) =>
    JSON.stringify({ event: "order.placed", order_id: zincId, status: "order_placed", data: { price_components: { subtotal: 2100, shipping: 0, tax: 159, total: 2259 } } });
  const failedBody = (zincId: string, errorType: unknown) =>
    JSON.stringify({ event: "order.failed", order_id: zincId, data: { error_type: errorType, error: "x" } });

  it("order.failed max_price_exceeded becomes price_up, and the round needs the buyer", async () => {
    const zincId = randomUUID();
    const { orderId, roundId } = await newOrder({ providerOrderId: zincId });
    expect(await send(failedBody(zincId, "max_price_exceeded"))).toEqual({ status: 200 });
    expect(await orderRow(orderId)).toMatchObject({ status: "failed", failure_type: "price_up" });
    expect(await roundRow(roundId)).toMatchObject({ status: "needs_attention", attention_reason: "price_up" });
  });

  it("order.failed product_out_of_stock (Zinc v2) needs the buyer for out of stock, so the out-of-stock email asks for another gift", async () => {
    const zincId = randomUUID();
    const { orderId, roundId } = await newOrder({ providerOrderId: zincId });
    expect(await send(failedBody(zincId, "product_out_of_stock"))).toEqual({ status: 200 });
    expect(await orderRow(orderId)).toMatchObject({ status: "failed", failure_type: "out_of_stock" });
    expect(await roundRow(roundId)).toMatchObject({ status: "needs_attention", attention_reason: "out_of_stock" });
  });

  it("order.failed product_unavailable (Zinc v2, a product the store no longer sells) needs the buyer the same way, so the email asks for another gift", async () => {
    const zincId = randomUUID();
    const { orderId, roundId } = await newOrder({ providerOrderId: zincId });
    expect(await send(failedBody(zincId, "product_unavailable"))).toEqual({ status: 200 });
    expect(await orderRow(orderId)).toMatchObject({ status: "failed", failure_type: "out_of_stock" });
    expect(await roundRow(roundId)).toMatchObject({ status: "needs_attention", attention_reason: "out_of_stock" });
  });

  it.each(["product_unavailable", "product_not_found"])(
    "order.failed %s on a list gift marks the gift unavailable on the list, once (T128)",
    async (code) => {
      const itemId = await newListItem();
      const zincId = randomUUID();
      const { orderId, userId } = await newOrder({ providerOrderId: zincId, listItemId: itemId });
      expect(await send(failedBody(zincId, code))).toEqual({ status: 200 });
      expect(await unavailableAt(itemId)).not.toBeNull();
      expect(events("lists.item_unavailable")).toEqual([
        expect.objectContaining({ user_id: userId, order_id: orderId, item_id: itemId, code, result: "marked" }),
      ]);
    },
  );

  it("order.failed product_out_of_stock on a list gift leaves the list alone: a sell-out isn't a removal (T128)", async () => {
    const itemId = await newListItem();
    const zincId = randomUUID();
    await newOrder({ providerOrderId: zincId, listItemId: itemId });
    expect(await send(failedBody(zincId, "product_out_of_stock"))).toEqual({ status: 200 });
    expect(await unavailableAt(itemId)).toBeNull();
    expect(events("lists.item_unavailable")).toEqual([]);
  });

  it("order.failed product_unavailable on an AI idea touches no list (T128)", async () => {
    const zincId = randomUUID();
    const { orderId } = await newOrder({ providerOrderId: zincId });
    expect(await send(failedBody(zincId, "product_unavailable"))).toEqual({ status: 200 });
    expect(await orderRow(orderId)).toMatchObject({ status: "failed", failure_type: "out_of_stock" });
    expect(events("lists.item_unavailable")).toEqual([]);
  });

  it("order.failed shipping_address_invalid (Zinc v2) on the buyer's own address holds a new order for a fixed address", async () => {
    const zincId = randomUUID();
    const { orderId, roundId } = await newOrder({ providerOrderId: zincId });
    expect(await send(failedBody(zincId, "shipping_address_invalid"))).toEqual({ status: 200 });
    expect(await orderRow(orderId)).toMatchObject({ status: "failed", failure_type: "invalid_shipping_address" });
    const held = await pg.query("select status, hold_reason from concierge.orders where round_id = $1 and id <> $2", [roundId, orderId]);
    expect(held.rows).toEqual([{ status: "held", hold_reason: "address" }]);
  });

  it("a failure is emailed at once: the engine takes the round straight away (ALL-32, owner rule)", async () => {
    const zincId = randomUUID();
    const { roundId } = await newOrder({ providerOrderId: zincId });
    await send(failedBody(zincId, "out_of_stock"));
    expect(advanceRound).toHaveBeenCalledWith(roundId);
    // A placed order gets the "ordered" email instead.
    const other = randomUUID();
    const placed = await newOrder({ providerOrderId: other });
    zincPlaced(placed.orderId, other);
    advanceRound.mockClear();
    await send(placedBody(other));
    expect(advanceRound).not.toHaveBeenCalled();
    expect(orderPlaced).toHaveBeenCalledWith(placed.roundId);
  });

  // S2: the round closed (deadline) with the order still placing; its failure still reaches the buyer.
  it("a failure on a round that already closed is told through tellOrdered (the late-failure email)", async () => {
    const zincId = randomUUID();
    const { orderId, roundId } = await newOrder({ providerOrderId: zincId });
    await pg.query("select concierge.cancel_held($1, 'deadline')", [roundId]);
    await send(failedBody(zincId, "out_of_stock"));
    expect(await roundRow(roundId)).toMatchObject({ status: "skipped" });
    expect((await pg.query("select failed_after_close from concierge.orders where id = $1", [orderId])).rows[0]).toEqual({ failed_after_close: true });
    expect(advanceRound).not.toHaveBeenCalled();
    expect(orderPlaced).toHaveBeenCalledWith(roundId);
  });

  it("a late failure for an order already placed changes nothing", async () => {
    const zincId = randomUUID();
    const { orderId } = await newOrder({ providerOrderId: zincId });
    zincPlaced(orderId, zincId);
    await send(placedBody(zincId));
    const first = await orderRow(orderId);
    expect(first.status).toBe("placed");
    expect(await send(failedBody(zincId, "out_of_stock"))).toEqual({ status: 200 });
    expect(await orderRow(orderId)).toEqual(first);
  });

  it.each([
    ["out_of_stock", "out_of_stock"],
    ["invalid_shipping_address", "invalid_shipping_address"],
    // Zinc v2's names for the same reasons.
    ["product_out_of_stock", "out_of_stock"],
    ["product_variant_unavailable", "out_of_stock"],
    ["product_not_found", "out_of_stock"],
    ["shipping_address_invalid", "invalid_shipping_address"],
    ["shipping_unavailable", "failed"],
    ["something_new", "failed"],
  ])("order.failed %s is stored as %s", async (errorType, stored) => {
    const zincId = randomUUID();
    const { orderId } = await newOrder({ providerOrderId: zincId });
    expect(await send(failedBody(zincId, errorType))).toEqual({ status: 200 });
    expect(await orderRow(orderId)).toMatchObject({ status: "failed", failure_type: stored });
  });

  it("order.placed whose data.status is a number still settles the order", async () => {
    const zincId = randomUUID();
    const { orderId } = await newOrder({ providerOrderId: zincId });
    zincPlaced(orderId, zincId);
    expect(await send(JSON.stringify({ event: "order.placed", order_id: zincId, data: { status: 200 } }))).toEqual({ status: 200 });
    expect((await orderRow(orderId)).status).toBe("placed");
  });

  it("order.failed whose error_type isn't text still fails the order, as a plain failure", async () => {
    const zincId = randomUUID();
    const { orderId } = await newOrder({ providerOrderId: zincId });
    expect(await send(failedBody(zincId, 7))).toEqual({ status: 200 });
    expect(events("zinc.webhook_bad_error_type")).toHaveLength(1);
    expect(await orderRow(orderId)).toMatchObject({ status: "failed", failure_type: "failed" });
  });

  it("a bad price block still records the status and answers 200; Zinc's own prices are used when it has them", async () => {
    const bad = (zincId: string) => JSON.stringify({ event: "order.placed", order_id: zincId, data: { price_components: { subtotal: 2100, total: 2259.5 } } });
    const zincId = randomUUID();
    const { orderId } = await newOrder({ providerOrderId: zincId });
    zincPlaced(orderId, zincId, false);
    expect(await send(bad(zincId))).toEqual({ status: 200 });
    expect(await orderRow(orderId)).toMatchObject({ status: "placed", subtotal_cents: null, total_cents: null, provider_order_id: zincId });
    expect(events("zinc.webhook_bad_price")).toHaveLength(1);
    const other = randomUUID();
    const withPrices = await newOrder({ providerOrderId: other });
    zincPlaced(withPrices.orderId, other);
    expect(await send(bad(other))).toEqual({ status: 200 });
    expect(await orderRow(withPrices.orderId)).toMatchObject({ status: "placed", subtotal_cents: 2100, total_cents: 2259 });
  });

  it("Zinc being unavailable on the fallback lookup is a failure (Zinc retries); a definitive 404 or 401 is acknowledged", async () => {
    const { orderId } = await newOrder();
    for (const status of [503, 429]) {
      zinc.lookupStatus = status;
      await expect(send(placedBody(randomUUID()))).rejects.toThrow();
    }
    for (const status of [404, 401]) {
      zinc.lookupStatus = status;
      expect(await send(placedBody(randomUUID()))).toEqual({ status: 200 });
    }
    expect(events("zinc.unknown_order")).toHaveLength(2);
    expect(await orderRow(orderId)).toMatchObject({ status: "placing" });
  });

  it("an order that already has a different provider_order_id is not overwritten", async () => {
    const saved = randomUUID();
    const { orderId } = await newOrder({ providerOrderId: saved });
    const other = randomUUID();
    // Zinc has another order naming ours in its metadata.
    zincPlaced(orderId, other);
    expect(await send(placedBody(other))).toEqual({ status: 200 });
    expect(await orderRow(orderId)).toMatchObject({ status: "placing", provider_order_id: saved });
    expect(events("zinc.webhook_provider_id_mismatch")).toHaveLength(1);
  });
});
