// Zinc tracking, shipped, estimate, delivered and store-cancel events (ALL-33 Task 3) on card
// orders, through the app's webhook, the only one since the wallet went (planning 72). Our own
// database is real (local Supabase, E5); only Zinc is faked. Skipped when the local database
// isn't running. Settings are read from the real app_settings, except where a test overrides one
// in memory: the local database is shared, so no test changes a setting there.
import { createHmac, randomUUID } from "node:crypto";
import { createClient } from "@supabase/supabase-js";
import { Client } from "pg";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { Database } from "@gifts-af/core";
import { LOCAL_DB, localStack } from "../../../test/local-db";
import { handleAppZincWebhook } from "../zinc/events";
import { connectKey } from "../zinc/orders";

const stack = await localStack({ api: true });
const dbUp = stack !== null;
const supabase = stack?.supabase ?? null;

const APP_KEY = `zn_test_app_${randomUUID()}`;
const APP_SECRET = `zn_whsec_app_${randomUUID()}`;
const sign = (body: string) => createHmac("sha256", APP_SECRET).update(body).digest("hex");

describe.skipIf(!dbUp)("Zinc tracking events (real local database, fake Zinc)", () => {
  let pg: Client;
  const users: string[] = [];
  const advanceRound = vi.fn<(roundId: string) => Promise<unknown>>(async () => {});
  const orderPlaced = vi.fn<(roundId: string) => Promise<unknown>>(async () => {});
  const tellDelivered = vi.fn<(roundId: string) => Promise<unknown>>(async () => {});
  const tellShipped = vi.fn<(orderId: string) => Promise<unknown>>(async () => {});
  const zincGets: string[] = [];
  /** Zinc's orders by Zinc's id; metadata.order_id is our reference. */
  const zincOrders: Record<string, Record<string, unknown>> = {};
  const zincStatus: Record<string, number> = {};
  let overrides: Record<string, number> = {};

  beforeAll(async () => {
    pg = new Client({ connectionString: LOCAL_DB });
    await pg.connect();
  });
  afterAll(async () => {
    if (users.length) await pg.query("delete from auth.users where id = any($1::uuid[])", [users]);
    await pg.end();
  });
  beforeEach(() => {
    overrides = {};
    for (const f of [advanceRound, orderPlaced, tellDelivered, tellShipped]) f.mockClear();
  });

  // Zinc reads only with the app's key: Get Order by Zinc's id (tracking), and the lookup by our
  // reference (Zinc's charge, read before a card order still placing settles).
  const fakeFetch = (async (url: string, init?: RequestInit) => {
    const auth = (init?.headers as Record<string, string> | undefined)?.Authorization;
    if (auth !== `Bearer ${APP_KEY}`) return new Response(null, { status: 401 });
    const u = new URL(url);
    if (u.pathname === "/orders") {
      const ref = u.searchParams.get("metadata_value");
      zincGets.push(`ref:${ref}`);
      const found = Object.values(zincOrders).filter((o) => (o.metadata as { order_id?: string } | undefined)?.order_id === ref);
      return new Response(JSON.stringify({ orders: found }), { status: 200 });
    }
    const id = u.pathname.replace("/orders/", "");
    zincGets.push(id);
    const forced = zincStatus[id];
    if (forced) return new Response(null, { status: forced });
    const order = zincOrders[id];
    return new Response(order ? JSON.stringify(order) : null, { status: order ? 200 : 404 });
  }) as unknown as typeof fetch;

  async function setting(key: string): Promise<number> {
    if (key in overrides) return overrides[key];
    const { rows } = await pg.query("select value from concierge.app_settings where key = $1", [key]);
    if (!rows.length) throw new Error(`Setting ${key} is missing.`);
    return Number(rows[0].value);
  }

  const deps = () => ({
    db: createClient<Database>(supabase!.url, supabase!.serviceRoleKey, { auth: { persistSession: false } }),
    http: { base: "https://zinc.test", timeoutMs: 1000, fetch: fakeFetch },
    env: "test" as const,
    now: new Date(),
    advanceRound,
    orderPlaced,
    tellDelivered,
    tellShipped,
    setting,
    secret: APP_SECRET,
    connectKey: connectKey(APP_KEY),
  });

  type Account = { userId: string };
  /** A buyer with a saved card. */
  async function newAccount(): Promise<Account> {
    const userId = randomUUID();
    users.push(userId);
    await pg.query(
      `insert into auth.users (id, instance_id, aud, role, email, raw_user_meta_data, created_at, updated_at)
       values ($1, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', $2, '{}', now(), now())`,
      [userId, `tracking-${userId}@example.com`],
    );
    await pg.query(
      `insert into concierge.accounts (user_id, paid_features, buyer_phone, funding_mode, stripe_customer_id, stripe_payment_method_id)
       values ($1, true, '5555550100', 'connect', $2, $3)`,
      [userId, `cus_${userId}`, `pm_${userId}`],
    );
    return { userId };
  }

  /** A card order for `goodsCents`; the most it can charge is the goods plus $3.05 of fees (no test here checks the fee math). */
  async function insertCardOrder(a: Account, roundId: string, ideaId: string, zincId: string, goodsCents: number): Promise<string> {
    const order = await pg.query(
      `insert into concierge.orders (user_id, round_id, idea_id, funding_mode, max_price_cents, fee_cents, status, provider_order_id, ship_to, ship_city, ship_state,
                                     margin_cents, zinc_fee_cents, card_fee_bps, card_fee_fixed_cents, max_charge_cents, payment_method_id)
       values ($1, $2, $3, 'connect', $5, 305, 'placing', $4, 'recipient', 'Dayton', 'OH', 100, 100, 290, 30, $5 + 305, $6) returning id`,
      [a.userId, roundId, ideaId, zincId, goodsCents, `pm_${a.userId}`],
    );
    const orderId: string = order.rows[0].id;
    // Zinc's own copy: placed, naming our order in its metadata.
    zincOrders[zincId] = { id: zincId, status: "order_placed", job_result: { success: true }, connect: { state: "captured", final_charge: goodsCents + 305 }, metadata: { order_id: orderId } };
    return orderId;
  }

  /** A card order Zinc knows as `zincId`: placed (the usual case) or still placing (order.placed was lost). */
  async function newOrder(a: Account, zincId: string, status: "placed" | "placing" = "placed", occasionInDays = 37) {
    const person = await pg.query("insert into public.people (user_id, name, relationship) values ($1, 'P', 'friend') returning id", [a.userId]);
    const occasion = await pg.query("insert into concierge.occasions (user_id, person_id, kind) values ($1, $2, 'christmas') returning id", [a.userId, person.rows[0].id]);
    const round = await pg.query(
      `insert into concierge.gift_rounds (user_id, person_id, occasion_id, occasion_year, occasion_date, ship_by_deadline, budget_cents, status, next_action_at)
       values ($1, $2, $3, 2030, current_date + $4::int, current_date + $4::int - 7, 5000, 'ordered', now()) returning id`,
      [a.userId, person.rows[0].id, occasion.rows[0].id, occasionInDays],
    );
    const idea = await pg.query(
      "insert into concierge.gift_ideas (user_id, round_id, title, price_cents, est_total_cents, goods_cents, rank) values ($1, $2, 'Mug', 4000, 4500, 4500, 1) returning id",
      [a.userId, round.rows[0].id],
    );
    const roundId: string = round.rows[0].id;
    const orderId = await insertCardOrder(a, roundId, idea.rows[0].id, zincId, 4500);
    await pg.query("select concierge.reconcile_round($1)", [roundId]);
    if (status === "placed") {
      await pg.query("select concierge.settle_order($1, $2, 'placed', 'failed', '{}'::jsonb)", [a.userId, orderId]);
    }
    return { orderId, roundId };
  }

  const orderRow = async (id: string) =>
    (
      await pg.query(
        `select status, packages, est_delivery_date::text as est, placed_at is not null as placed, delivered_by,
                tracking_event_at, updated_at::text as u
           from concierge.orders where id = $1`,
        [id],
      )
    ).rows[0];
  const roundStatus = async (id: string) => (await pg.query("select status::text as s from concierge.gift_rounds where id = $1", [id])).rows[0].s;

  const ups = { carrier: "UPS", tracking_number: "1Z999", status: "in_transit" };
  const event = (name: string, zincId: string, data: Record<string, unknown> = {}, timestamp = "2030-12-01T10:00:00Z") =>
    JSON.stringify({ event: name, order_id: zincId, timestamp, data });
  const shippedBody = (zincId: string, timestamp?: string) => event("order.shipped", zincId, { tracking_numbers: [ups] }, timestamp);
  // The buyer isn't named: the app's webhook finds the order first and the user comes from it.
  const send = (_a: Account, body: string) => handleAppZincWebhook(body, sign(body), deps());

  /** Zinc's Get Order with an estimate and the extra fields we must never keep. */
  const zincOrderWithEstimate = (zincId: string, est = "2030-12-05") => {
    zincOrders[zincId] = {
      ...zincOrders[zincId],
      id: zincId,
      tracking_numbers: [
        {
          ...ups,
          estimated_delivery_date: est,
          zinc_tracking_url: "https://track.zinc.test/1Z999",
          delivery_proof_url: "https://proof.test/photo.jpg",
          checkpoints: [{ location: "Dayton, OH" }],
        },
      ],
    };
  };

  function logLines(spy: { mock: { calls: unknown[][] } }, name: string) {
    return spy.mock.calls
      .map((c) => String(c[0]))
      .filter((l) => l.includes(`"${name}"`))
      .map((l) => JSON.parse(l) as Record<string, unknown>);
  }

  it("shipped saves whitelisted packages and the fetched estimate", async () => {
    const a = await newAccount();
    const zincId = randomUUID();
    const { orderId } = await newOrder(a, zincId);
    zincOrderWithEstimate(zincId);
    expect(await send(a, shippedBody(zincId))).toEqual({ status: 200 });
    expect(zincGets).toContain(zincId);
    const row = await orderRow(orderId);
    expect(row).toMatchObject({ status: "shipped", est: "2030-12-05" });
    expect(row.packages).toEqual([
      {
        carrier: "UPS",
        tracking_number: "1Z999",
        status: "in_transit",
        estimated_delivery_date: "2030-12-05",
        tracking_url: "https://track.zinc.test/1Z999",
      },
    ]);
    // tracking_received saves too, without moving the order to shipped.
    const b = randomUUID();
    const other = await newOrder(a, b);
    zincOrderWithEstimate(b, "2030-12-07");
    await send(a, event("order.tracking_received", b, { tracking_numbers: [ups] }));
    expect(await orderRow(other.orderId)).toMatchObject({ status: "placed", est: "2030-12-07" });
  });

  it("a shipped event hands the order to the shipped email; tracking on a placed order doesn't (T121)", async () => {
    const a = await newAccount();
    const zincId = randomUUID();
    const { orderId } = await newOrder(a, zincId);
    zincOrderWithEstimate(zincId);
    await send(a, event("order.tracking_received", zincId, { tracking_numbers: [ups] }));
    expect(tellShipped).not.toHaveBeenCalled();
    await send(a, shippedBody(zincId));
    expect(tellShipped).toHaveBeenCalledWith(orderId);
    // A replay asks again; the email's own key sends it once (tracking-shipped.test.ts).
    expect(await send(a, shippedBody(zincId))).toEqual({ status: 200 });
    expect(tellShipped.mock.calls.every(([id]) => id === orderId)).toBe(true);
  });

  it("a shipped email that throws is deferred to the tick, and the event is still done", async () => {
    const a = await newAccount();
    const zincId = randomUUID();
    const { orderId } = await newOrder(a, zincId);
    zincOrderWithEstimate(zincId);
    tellShipped.mockRejectedValueOnce(new Error("email down"));
    expect(await send(a, shippedBody(zincId))).toEqual({ status: 200 });
    expect(await orderRow(orderId)).toMatchObject({ status: "shipped" });
  });

  it("the same shipped event twice saves once", async () => {
    const a = await newAccount();
    const zincId = randomUUID();
    const { orderId } = await newOrder(a, zincId);
    zincOrderWithEstimate(zincId);
    await send(a, shippedBody(zincId));
    const first = await orderRow(orderId);
    expect(await send(a, shippedBody(zincId))).toEqual({ status: 200 });
    expect(await orderRow(orderId)).toEqual(first);
    // An older event after it changes nothing either.
    await send(a, event("order.tracking_received", zincId, { tracking_numbers: [{ ...ups, status: "label_created" }] }, "2030-11-30T10:00:00Z"));
    expect(await orderRow(orderId)).toEqual(first);
  });

  it("shipped on a placing order settles it placed first and sends the ordered email", async () => {
    const a = await newAccount();
    const zincId = randomUUID();
    const { orderId, roundId } = await newOrder(a, zincId, "placing");
    zincOrderWithEstimate(zincId);
    await send(a, shippedBody(zincId));
    expect(await orderRow(orderId)).toMatchObject({ status: "shipped", placed: true, est: "2030-12-05" });
    expect(orderPlaced).toHaveBeenCalledTimes(1);
    expect(orderPlaced).toHaveBeenCalledWith(roundId);
  });

  it("an impossible estimate date is 200, logged with ids only, and changes nothing", async () => {
    const a = await newAccount();
    const zincId = randomUUID();
    const { orderId } = await newOrder(a, zincId);
    zincOrderWithEstimate(zincId);
    await send(a, shippedBody(zincId));
    const before = await orderRow(orderId);
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    try {
      const body = event("order.estimated_delivery_updated", zincId, { estimated_delivery: "2030-02-30" }, "2030-12-02T10:00:00Z");
      expect(await send(a, body)).toEqual({ status: 200 });
      const lines = logLines(log, "tracking.bad_estimate");
      expect(lines).toEqual([expect.objectContaining({ user_id: a.userId, order_id: orderId })]);
      expect(JSON.stringify(lines)).not.toContain("2030-02-30");
    } finally {
      log.mockRestore();
    }
    expect(await orderRow(orderId)).toEqual(before);
  });

  it("a shipped event with an impossible package estimate saves the package without it", async () => {
    const a = await newAccount();
    const zincId = randomUUID();
    const { orderId } = await newOrder(a, zincId);
    zincOrderWithEstimate(zincId, "2030-02-30");
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    try {
      const body = event("order.shipped", zincId, { tracking_numbers: [{ ...ups, estimated_delivery_date: "2030-02-30" }] });
      expect(await send(a, body)).toEqual({ status: 200 });
      expect(logLines(log, "tracking.bad_estimate")).toEqual([expect.objectContaining({ user_id: a.userId, order_id: orderId })]);
    } finally {
      log.mockRestore();
    }
    const row = await orderRow(orderId);
    expect(row).toMatchObject({ status: "shipped", est: null });
    expect(row.packages).toEqual([
      { carrier: "UPS", tracking_number: "1Z999", status: "in_transit", tracking_url: "https://track.zinc.test/1Z999" },
    ]);
  });

  it("estimate updated saves the new date", async () => {
    const a = await newAccount();
    const zincId = randomUUID();
    const { orderId } = await newOrder(a, zincId);
    zincOrderWithEstimate(zincId);
    await send(a, shippedBody(zincId));
    const gets = zincGets.length;
    await send(a, event("order.estimated_delivery_updated", zincId, { estimated_delivery: "2030-12-09T00:00:00Z" }, "2030-12-02T10:00:00Z"));
    expect(await orderRow(orderId)).toMatchObject({ status: "shipped", est: "2030-12-09" });
    expect(zincGets.length).toBe(gets);
  });

  it("delivered moves the round to delivered and calls tellDelivered once", async () => {
    const a = await newAccount();
    const zincId = randomUUID();
    const { orderId, roundId } = await newOrder(a, zincId);
    zincOrderWithEstimate(zincId);
    await send(a, shippedBody(zincId));
    await send(a, event("order.delivered", zincId));
    expect(await orderRow(orderId)).toMatchObject({ status: "delivered", delivered_by: "zinc" });
    expect(await roundStatus(roundId)).toBe("delivered");
    // A repeat changes nothing and is logged as ignored, with ids only.
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    try {
      await send(a, event("order.delivered", zincId));
      expect(logLines(log, "tracking.event_ignored")).toEqual([
        expect.objectContaining({ user_id: a.userId, order_id: orderId, status: "delivered" }),
      ]);
    } finally {
      log.mockRestore();
    }
    expect(tellDelivered).toHaveBeenCalledTimes(1);
    expect(tellDelivered).toHaveBeenCalledWith(roundId);
  });

  it("a tellDelivered throw is logged and the webhook still answers 200", async () => {
    const a = await newAccount();
    const zincId = randomUUID();
    const { orderId } = await newOrder(a, zincId);
    tellDelivered.mockRejectedValueOnce(new Error("email down"));
    expect(await send(a, event("order.delivered", zincId))).toEqual({ status: 200 });
    expect(await orderRow(orderId)).toMatchObject({ status: "delivered" });
  });

  it("off switch logs and changes nothing", async () => {
    const a = await newAccount();
    const zincId = randomUUID();
    const { orderId, roundId } = await newOrder(a, zincId);
    zincOrderWithEstimate(zincId);
    overrides.order_tracking_enabled = 0;
    const before = await orderRow(orderId);
    const gets = zincGets.length;
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    try {
      for (const name of ["order.shipped", "order.tracking_received", "order.estimated_delivery_updated", "order.delivered"]) {
        expect(await send(a, event(name, zincId, { tracking_numbers: [ups], estimated_delivery: "2030-12-09" }))).toEqual({ status: 200 });
      }
      expect(logLines(log, "tracking.event_ignored")).toHaveLength(4);
      expect(logLines(log, "tracking.event_ignored")[0]).toMatchObject({ zinc_event: expect.any(String), reason: "off" });
    } finally {
      log.mockRestore();
    }
    expect(await orderRow(orderId)).toEqual(before);
    expect(await roundStatus(roundId)).toBe("ordered");
    expect(zincGets.length).toBe(gets);
    expect(tellDelivered).not.toHaveBeenCalled();
  });

  it("estimate fetch failing still saves packages", async () => {
    const a = await newAccount();
    const zincId = randomUUID();
    const { orderId } = await newOrder(a, zincId);
    zincStatus[zincId] = 503;
    expect(await send(a, shippedBody(zincId))).toEqual({ status: 200 });
    const row = await orderRow(orderId);
    expect(row).toMatchObject({ status: "shipped", est: null });
    expect(row.packages).toEqual([{ carrier: "UPS", tracking_number: "1Z999", status: "in_transit" }]);
  });

  it("zinc_tracking_fetch_enabled = 0 saves packages without fetching", async () => {
    const a = await newAccount();
    const zincId = randomUUID();
    const { orderId } = await newOrder(a, zincId);
    zincOrderWithEstimate(zincId);
    overrides.zinc_tracking_fetch_enabled = 0;
    const gets = zincGets.length;
    await send(a, shippedBody(zincId));
    expect(zincGets.length).toBe(gets);
    const row = await orderRow(orderId);
    expect(row).toMatchObject({ status: "shipped", est: null });
    expect(row.packages).toEqual([{ carrier: "UPS", tracking_number: "1Z999", status: "in_transit" }]);
  });

  it("a late shipped event sends no email itself (news waits for the daily run)", async () => {
    const a = await newAccount();
    const zincId = randomUUID();
    // The occasion is in 3 days; the carrier says 10.
    const { orderId } = await newOrder(a, zincId, "placed", 3);
    const late = new Date(Date.now() + 10 * 86_400_000).toISOString().slice(0, 10);
    zincOrderWithEstimate(zincId, late);
    await send(a, shippedBody(zincId));
    expect(await orderRow(orderId)).toMatchObject({ status: "shipped", est: late });
    for (const f of [orderPlaced, advanceRound, tellDelivered]) expect(f).not.toHaveBeenCalled();
  });

  it("two copies of the same event at once change the order once", async () => {
    const a = await newAccount();
    const zincId = randomUUID();
    const { orderId, roundId } = await newOrder(a, zincId);
    zincOrderWithEstimate(zincId);
    const results = await Promise.all([send(a, shippedBody(zincId)), send(a, shippedBody(zincId))]);
    expect(results).toEqual([{ status: 200 }, { status: 200 }]);
    const row = await orderRow(orderId);
    expect(row).toMatchObject({ status: "shipped", est: "2030-12-05" });
    expect(row.packages).toHaveLength(1);
    await Promise.all([send(a, event("order.delivered", zincId)), send(a, event("order.delivered", zincId))]);
    expect(await roundStatus(roundId)).toBe("delivered");
    expect(tellDelivered).toHaveBeenCalledTimes(1);
  });

  it("available_for_pickup is logged and ignored", async () => {
    const a = await newAccount();
    const zincId = randomUUID();
    const { orderId } = await newOrder(a, zincId);
    const before = await orderRow(orderId);
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    try {
      expect(await send(a, event("order.available_for_pickup", zincId, { tracking_numbers: [ups] }))).toEqual({ status: 200 });
      expect(logLines(log, "tracking.event_ignored")).toEqual([expect.objectContaining({ zinc_event: "order.available_for_pickup", reason: "pickup" })]);
    } finally {
      log.mockRestore();
    }
    expect(await orderRow(orderId)).toEqual(before);
  });

  // ─── Store cancellations: always handled, whatever the tracking switch says ───

  /** Another gift on the same round, placed with Zinc as `zincId`. */
  async function secondOrder(a: Account, roundId: string, zincId: string) {
    const idea = await pg.query(
      "insert into concierge.gift_ideas (user_id, round_id, title, price_cents, est_total_cents, goods_cents, rank) values ($1, $2, 'Apron', 3000, 3500, 3500, 2) returning id",
      [a.userId, roundId],
    );
    const orderId = await insertCardOrder(a, roundId, idea.rows[0].id, zincId, 3500);
    await pg.query("select concierge.settle_order($1, $2, 'placed', 'failed', '{}'::jsonb)", [a.userId, orderId]);
    return orderId;
  }
  const cancelled = (zincId: string) => event("order.cancelled", zincId, { refund_amount: 4500 });
  const failureRow = async (id: string) =>
    (await pg.query("select status, failure_type, resolved, failed_after_close, placed_at is not null as placed from concierge.orders where id = $1", [id])).rows[0];

  it("cancel before ship-by fails the order and tells the buyer through the failure path (AC-8)", async () => {
    const a = await newAccount();
    const zincId = randomUUID();
    const { orderId, roundId } = await newOrder(a, zincId);
    expect(await send(a, cancelled(zincId))).toEqual({ status: 200 });
    expect(await failureRow(orderId)).toMatchObject({ status: "failed", failure_type: "store_cancelled", resolved: false });
    expect(await roundStatus(roundId)).toBe("needs_attention");
    expect(advanceRound).toHaveBeenCalledTimes(1);
    expect(advanceRound).toHaveBeenCalledWith(roundId);
    expect(tellDelivered).not.toHaveBeenCalled();
  });

  it("cancel is handled with order_tracking_enabled = 0 (AC-15)", async () => {
    const a = await newAccount();
    const zincId = randomUUID();
    const { orderId, roundId } = await newOrder(a, zincId);
    overrides.order_tracking_enabled = 0;
    overrides.late_check_enabled = 0;
    expect(await send(a, cancelled(zincId))).toEqual({ status: 200 });
    expect(await failureRow(orderId)).toMatchObject({ status: "failed", failure_type: "store_cancelled" });
    expect(advanceRound).toHaveBeenCalledWith(roundId);
  });

  it("cancel after ship-by sends nothing now and leaves the order resolved (AC-9)", async () => {
    const a = await newAccount();
    const zincId = randomUUID();
    // The occasion is in 3 days, so the ship-by date has passed.
    const { orderId, roundId } = await newOrder(a, zincId, "placed", 3);
    const other = await secondOrder(a, roundId, randomUUID());
    expect(await send(a, cancelled(zincId))).toEqual({ status: 200 });
    expect(await failureRow(orderId)).toMatchObject({ status: "failed", failure_type: "store_cancelled", resolved: true, failed_after_close: false });
    // Another gift is still on its way.
    expect(await roundStatus(roundId)).toBe("ordered");
    for (const f of [orderPlaced, advanceRound, tellDelivered]) expect(f).not.toHaveBeenCalled();
    expect((await failureRow(other)).status).toBe("placed");
  });

  it("cancel on a delivered order is ignored (AC-10)", async () => {
    const a = await newAccount();
    const zincId = randomUUID();
    const { orderId, roundId } = await newOrder(a, zincId);
    await send(a, event("order.delivered", zincId));
    tellDelivered.mockClear();
    const before = await orderRow(orderId);
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    try {
      expect(await send(a, cancelled(zincId))).toEqual({ status: 200 });
      expect(logLines(log, "tracking.event_ignored")).toEqual([
        expect.objectContaining({ user_id: a.userId, order_id: orderId, zinc_event: "order.cancelled", status: "delivered" }),
      ]);
    } finally {
      log.mockRestore();
    }
    expect(await orderRow(orderId)).toEqual(before);
    expect(await roundStatus(roundId)).toBe("delivered");
    for (const f of [advanceRound, tellDelivered, orderPlaced]) expect(f).not.toHaveBeenCalled();
  });

  it.each(["placing", "unconfirmed"])(
    "cancel on a %s order is a plain failure: never placed, no refund, told as a failure, and can be tried again",
    async (status) => {
      const a = await newAccount();
      const zincId = randomUUID();
      const { orderId, roundId } = await newOrder(a, zincId, "placing");
      await pg.query("update concierge.orders set status = $2 where id = $1", [orderId, status]);
      const log = vi.spyOn(console, "log").mockImplementation(() => {});
      try {
        expect(await send(a, cancelled(zincId))).toEqual({ status: 200 });
        expect(logLines(log, "tracking.store_cancelled")).toEqual([]);
        expect(logLines(log, "zinc.order_settled")).toEqual([
          expect.objectContaining({ user_id: a.userId, order_id: orderId, status: "failed", code: "zinc_cancelled" }),
        ]);
      } finally {
        log.mockRestore();
      }
      expect(await failureRow(orderId)).toMatchObject({ status: "failed", failure_type: "failed", resolved: false, placed: false });
      const row = (await pg.query("select refund_cents, failure_code from concierge.orders where id = $1", [orderId])).rows[0];
      expect(row).toEqual({ refund_cents: null, failure_code: "zinc_cancelled" });
      expect(await roundStatus(roundId)).toBe("needs_attention");
      expect(advanceRound).toHaveBeenCalledWith(roundId);
      expect(orderPlaced).toHaveBeenCalledWith(roundId);
      expect(tellDelivered).not.toHaveBeenCalled();
    },
  );

  it("cancel on a shipped order still goes through the store-cancel path", async () => {
    const a = await newAccount();
    const zincId = randomUUID();
    const { orderId, roundId } = await newOrder(a, zincId);
    expect(await send(a, shippedBody(zincId))).toEqual({ status: 200 });
    expect((await failureRow(orderId)).status).toBe("shipped");
    expect(await send(a, cancelled(zincId))).toEqual({ status: 200 });
    expect(await failureRow(orderId)).toMatchObject({ status: "failed", failure_type: "store_cancelled", placed: true });
    const row = (await pg.query("select refund_cents, failure_code from concierge.orders where id = $1", [orderId])).rows[0];
    expect(row).toEqual({ refund_cents: 4500, failure_code: null });
    expect(advanceRound).toHaveBeenCalledWith(roundId);
  });

  it("cancel keeps Zinc's refund_amount on the order, for the emails (owner, 2026-11-23)", async () => {
    const a = await newAccount();
    const zincId = randomUUID();
    const { orderId } = await newOrder(a, zincId);
    await send(a, cancelled(zincId));
    expect((await pg.query("select refund_cents from concierge.orders where id = $1", [orderId])).rows[0].refund_cents).toBe(4500);
  });

  it.each([
    ["missing", {}],
    ["a string", { refund_amount: "45.00" }],
    ["fractional", { refund_amount: 12.5 }],
    ["negative", { refund_amount: -1 }],
  ])("a refund_amount that's %s is not kept, and the cancel still applies", async (_, data) => {
    const a = await newAccount();
    const zincId = randomUUID();
    const { orderId } = await newOrder(a, zincId);
    expect(await send(a, event("order.cancelled", zincId, data))).toEqual({ status: 200 });
    const row = (await pg.query("select status, refund_cents from concierge.orders where id = $1", [orderId])).rows[0];
    expect(row).toEqual({ status: "failed", refund_cents: null });
  });

  it.each([
    ["a number", 20301205],
    ["an object", { date: "2030-12-05", previous: "2030-12-03" }],
  ])("an estimated_delivery that's %s never drops a money event (E4)", async (_, estimated_delivery) => {
    const a = await newAccount();
    const placedId = randomUUID();
    const placed = await newOrder(a, placedId, "placing");
    expect(await send(a, event("order.placed", placedId, { estimated_delivery }))).toEqual({ status: 200 });
    expect((await failureRow(placed.orderId)).status).toBe("placed");

    const cancelId = randomUUID();
    const toCancel = await newOrder(a, cancelId);
    expect(await send(a, event("order.cancelled", cancelId, { refund_amount: 4500, estimated_delivery }))).toEqual({ status: 200 });
    expect(await failureRow(toCancel.orderId)).toMatchObject({ status: "failed", failure_type: "store_cancelled" });
  });

  it("an estimate update whose estimated_delivery isn't a date is logged and changes nothing", async () => {
    const a = await newAccount();
    const zincId = randomUUID();
    const { orderId } = await newOrder(a, zincId);
    const before = await orderRow(orderId);
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    try {
      expect(await send(a, event("order.estimated_delivery_updated", zincId, { estimated_delivery: 20301205 }))).toEqual({ status: 200 });
      expect(logLines(log, "tracking.bad_estimate")).toEqual([expect.objectContaining({ user_id: a.userId, order_id: orderId })]);
    } finally {
      log.mockRestore();
    }
    expect(await orderRow(orderId)).toEqual(before);
  });

  it("cancel leaving every other gift delivered sends the delivered email", async () => {
    const a = await newAccount();
    const zincId = randomUUID();
    const { orderId, roundId } = await newOrder(a, zincId, "placed", 3);
    const otherZinc = randomUUID();
    await secondOrder(a, roundId, otherZinc);
    await send(a, event("order.delivered", otherZinc));
    expect(await roundStatus(roundId)).toBe("ordered");
    expect(tellDelivered).not.toHaveBeenCalled();
    await send(a, cancelled(zincId));
    expect((await failureRow(orderId)).status).toBe("failed");
    expect(await roundStatus(roundId)).toBe("delivered");
    expect(tellDelivered).toHaveBeenCalledTimes(1);
    expect(tellDelivered).toHaveBeenCalledWith(roundId);
    expect(advanceRound).not.toHaveBeenCalled();
  });

  it("a cancel's logs carry ids only", async () => {
    const a = await newAccount();
    const zincId = randomUUID();
    const { orderId, roundId } = await newOrder(a, zincId);
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    try {
      await send(a, cancelled(zincId));
      expect(logLines(log, "tracking.store_cancelled")).toEqual([
        { event: "tracking.store_cancelled", at: expect.any(String), user_id: a.userId, order_id: orderId, round_id: roundId, round_status: "needs_attention" },
      ]);
    } finally {
      log.mockRestore();
    }
  });

  it("logs tracking.order_updated with ids only", async () => {
    const a = await newAccount();
    const zincId = randomUUID();
    const { orderId } = await newOrder(a, zincId);
    zincOrderWithEstimate(zincId);
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    try {
      await send(a, shippedBody(zincId));
      const lines = logLines(log, "tracking.order_updated");
      expect(lines).toEqual([expect.objectContaining({ user_id: a.userId, order_id: orderId, zinc_event: "order.shipped", status: "shipped" })]);
      const all = log.mock.calls.map((c) => String(c[0])).join("\n");
      expect(all).not.toContain("1Z999");
      expect(all).not.toContain("track.zinc.test");
    } finally {
      log.mockRestore();
    }
  });
});
