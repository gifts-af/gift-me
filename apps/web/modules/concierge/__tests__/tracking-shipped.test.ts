import { addDays } from "@gifts-af/core";
import { describe, expect, it, vi } from "vitest";
import { localStack, ownStaleOrders } from "../../../test/local-db";
import { createSupabaseRoundStore } from "../rounds/store";
import { runShippedEmails, tellShippedOrder } from "../tracking/shipped";
import { heldRounds, type User } from "./round-engine-held";
import { BASE, captureLog, named } from "./round-engine-fakes";

vi.mock("server-only", () => ({}));

// The shipped email (T121): the real run, the real round store and the real local database (E5);
// only Zinc and the email service are faked. Each run is scoped to one test's user
// (ownStaleOrders), so the shared database's other orders are never told.

captureLog();

const stack = await localStack({ api: true });

describe.skipIf(!stack)("the shipped email (real local database)", () => {
  const held = heldRounds(stack?.supabase ?? null);
  const { mail, dayAt, wiring, approve, newUser, newRound, sends, inbox } = held;

  const TITLES = ["Cozy throw blanket", "Reading lamp"];

  /** A Christmas round (occasion on day 40) with `n` gifts bought and placed with Zinc. */
  async function placedRound(u: User, n = 1) {
    const r = await newRound(u, { totals: [4200, 3000].slice(0, n) });
    const orderIds: string[] = [];
    for (const [i, ideaId] of r.ideaIds.slice(0, n).entries()) {
      await held.pg.query("update concierge.gift_ideas set retailer = 'walmart', title = $2 where id = $1", [ideaId, TITLES[i]]);
      held.zinc.plan.set(`https://shop.test/p/${ideaId}`, ["timeout"]);
    }
    await approve(u, { roundId: r.roundId, ideaIds: r.ideaIds.slice(0, n) });
    const rows = (await held.pg.query("select o.id from concierge.orders o join concierge.gift_ideas i on i.id = o.idea_id where o.round_id = $1 order by i.rank", [r.roundId])).rows;
    for (const { id } of rows) {
      await held.pg.query("update concierge.orders set status = 'placing', hold_reason = null where id = $1", [id]);
      await held.pg.query("select concierge.settle_order($1, $2, 'placed', 'failed', $3::jsonb)", [
        u.userId,
        id,
        JSON.stringify({ provider_order_id: crypto.randomUUID(), total_cents: 3450 }),
      ]);
      orderIds.push(id);
    }
    await held.pg.query("select concierge.reconcile_round($1)", [r.roundId]);
    return { ...r, orderId: orderIds[0], orderIds };
  }

  let eventAt = Date.now();
  const UPS = [{ carrier: "ups", tracking_number: "1Z999AA10123456784", status: null, estimated_delivery_date: null, tracking_url: null }];
  /** A tracking event as the webhook saves it: `shipped` moves the order to shipped; the estimate is `n` days from today. */
  async function tracking(u: User, orderId: string, o: { shipped: boolean; n?: number; at?: number }) {
    const at = o.at ?? (eventAt += 60_000);
    await held.pg.query("select concierge.record_tracking($1, $2, $3, $4::jsonb, current_date + $5::int, $6)", [
      u.userId,
      orderId,
      o.shipped,
      JSON.stringify(UPS),
      o.n ?? 38,
      new Date(at).toISOString(),
    ]);
  }

  /** The shipped emails' deps on day `n`, scoped to `u`'s orders, wired as the tick and webhook do it. */
  function deps(u: User, n: number) {
    const { engine } = wiring(dayAt(n));
    return {
      store: createSupabaseRoundStore(ownStaleOrders(held.client(), [u.userId])),
      notify: engine.notify,
      today: addDays(held.today, n),
      setting: async (key: string) => Number((await held.pg.query("select value from concierge.app_settings where key = $1", [key])).rows[0].value),
    };
  }
  /** The tick's shipped step on day `n`. */
  const run = (u: User, n: number) => runShippedEmails(deps(u, n));
  /** The webhook's teller on day `n`, once an event left the order shipped. */
  const webhook = (u: User, orderId: string, n: number) => tellShippedOrder(orderId, deps(u, n));

  const lastText = (u: User) => mail.filter((m) => m.to === u.email).at(-1)!.text;

  it("a shipped gift is told once, with the carrier, the tracking link and the expected day", async () => {
    const u = await newUser();
    const r = await placedRound(u);
    await tracking(u, r.orderId, { shipped: true });
    const before = inbox(u).length;
    expect(await run(u, 1)).toEqual({ sent: 1 });
    expect(inbox(u).slice(before)).toEqual(["Mary's gift has shipped@1"]);
    const text = lastText(u);
    expect(text).toContain("The Cozy throw blanket for Mary's Christmas on");
    expect(text).toContain("has shipped with UPS.");
    expect(text).toContain("Track the package: https://www.ups.com/track?tracknum=1Z999AA10123456784");
    expect(text).toContain("It's expected");
    expect(text).toContain(`See Mary's gift: ${BASE}/rounds/${r.roundId}`);
    expect(await sends(r.roundId)).toContain(`shipped:${r.orderId}`);
    expect(named("tracking.shipped_sent").at(-1)).toEqual(expect.objectContaining({ user_id: u.userId, round_id: r.roundId, order_id: r.orderId }));
    // E6: ids only, never the buyer's email or the gift.
    expect(JSON.stringify(named("tracking.shipped_sent"))).not.toContain(u.email);

    // A replayed shipped event, then the next runs: never a second email.
    await tracking(u, r.orderId, { shipped: true });
    expect(await run(u, 2)).toEqual({ sent: 0 });
    expect(await run(u, 3)).toEqual({ sent: 0 });
    expect(inbox(u).slice(before)).toHaveLength(1);
  });

  it("two runs at once send one email", async () => {
    const u = await newUser();
    const r = await placedRound(u);
    await tracking(u, r.orderId, { shipped: true });
    const before = inbox(u).length;
    const results = await Promise.all([run(u, 1), run(u, 1), run(u, 1)]);
    expect(results.reduce((n, x) => n + x.sent, 0)).toBe(1);
    expect(inbox(u).slice(before)).toEqual(["Mary's gift has shipped@1"]);
  });

  it("a gift not shipped yet isn't told", async () => {
    const u = await newUser();
    const r = await placedRound(u);
    await tracking(u, r.orderId, { shipped: false });
    expect(await run(u, 1)).toEqual({ sent: 0 });
    expect(await sends(r.roundId)).not.toContain(`shipped:${r.orderId}`);
  });

  it("a gift the store cancelled after it shipped is never told shipped, even by a later shipped event", async () => {
    const u = await newUser();
    const r = await placedRound(u);
    await tracking(u, r.orderId, { shipped: true });
    await held.pg.query("select concierge.store_cancel_order($1, $2, current_date + 30, 3450)", [u.userId, r.orderId]);
    // A shipped event that arrives after the cancel changes nothing (status moves one way).
    await tracking(u, r.orderId, { shipped: true });
    const before = inbox(u).filter((s) => s.includes("has shipped")).length;
    expect(await run(u, 31)).toEqual({ sent: 0 });
    expect(inbox(u).filter((s) => s.includes("has shipped"))).toHaveLength(before);
    expect(await sends(r.roundId)).not.toContain(`shipped:${r.orderId}`);
  });

  it("a gift already delivered isn't told shipped", async () => {
    const u = await newUser();
    const r = await placedRound(u);
    await tracking(u, r.orderId, { shipped: true });
    await held.pg.query("select concierge.mark_delivered($1, $2, 'zinc')", [u.userId, r.orderId]);
    expect(await run(u, 1)).toEqual({ sent: 0 });
    expect(await sends(r.roundId)).not.toContain(`shipped:${r.orderId}`);
  });

  // ─── The webhook path, with the tick as its retry ───

  it("the webhook tells a shipped gift at once; a replayed event and the next tick send nothing", async () => {
    const u = await newUser();
    const r = await placedRound(u);
    await tracking(u, r.orderId, { shipped: true });
    const before = inbox(u).length;
    expect(await webhook(u, r.orderId, 0)).toBe(true);
    expect(inbox(u).slice(before)).toEqual(["Mary's gift has shipped@0"]);
    expect(await sends(r.roundId)).toContain(`shipped:${r.orderId}`);
    await tracking(u, r.orderId, { shipped: true });
    expect(await webhook(u, r.orderId, 0)).toBe(false);
    expect(await run(u, 1)).toEqual({ sent: 0 });
    expect(inbox(u).slice(before)).toHaveLength(1);
  });

  it("a webhook and a tick at the same time send one email", async () => {
    const u = await newUser();
    const r = await placedRound(u);
    await tracking(u, r.orderId, { shipped: true });
    const before = inbox(u).length;
    const [hook, tick] = await Promise.all([webhook(u, r.orderId, 1), run(u, 1)]);
    expect(Number(hook) + tick.sent).toBe(1);
    expect(inbox(u).slice(before)).toEqual(["Mary's gift has shipped@1"]);
  });

  it("the webhook tells a gift that ships after its occasion, saying it arrives after the day; the tick doesn't", async () => {
    const u = await newUser();
    const r = await placedRound(u);
    await tracking(u, r.orderId, { shipped: true, n: 44 });
    // The occasion is day 40: on day 41 the tick leaves it alone.
    expect(await run(u, 41)).toEqual({ sent: 0 });
    expect(await sends(r.roundId)).not.toContain(`shipped:${r.orderId}`);
    const before = inbox(u).length;
    expect(await webhook(u, r.orderId, 41)).toBe(true);
    expect(inbox(u).slice(before)).toEqual(["Mary's gift has shipped@41"]);
    expect(lastText(u)).toContain(", after Mary's Christmas.");
    expect(lastText(u)).toContain("Track the package: https://www.ups.com/track?tracknum=1Z999AA10123456784");
  });

  // ─── One email per round (ALL-219) ───

  /** How many of `u`'s emails since `before` name each gift. */
  const named2 = (u: User, before: number) => {
    const texts = mail.filter((m) => m.to === u.email).slice(before).map((m) => m.text);
    return TITLES.map((t) => texts.filter((x) => x.includes(t)).length);
  };

  it("two gifts of a round shipped together: one email lists both, each key recorded", async () => {
    const u = await newUser();
    const r = await placedRound(u, 2);
    for (const id of r.orderIds) await tracking(u, id, { shipped: true });
    const before = inbox(u).length;
    expect(await webhook(u, r.orderIds[0], 1)).toBe(true);
    expect(inbox(u).slice(before)).toEqual(["Mary's gifts have shipped@1"]);
    expect(lastText(u)).toContain("2 gifts for Mary's Christmas on");
    expect(named2(u, mail.filter((m) => m.to === u.email).length - 1)).toEqual([1, 1]);
    for (const id of r.orderIds) expect(await sends(r.roundId)).toContain(`shipped:${id}`);
    // The second gift's own event, and the tick: nothing more.
    expect(await webhook(u, r.orderIds[1], 1)).toBe(false);
    expect(await run(u, 2)).toEqual({ sent: 0 });
    expect(inbox(u).slice(before)).toHaveLength(1);
  });

  it("a gift that ships days later gets its own email then", async () => {
    const u = await newUser();
    const r = await placedRound(u, 2);
    await tracking(u, r.orderIds[0], { shipped: true });
    const before = inbox(u).length;
    expect(await webhook(u, r.orderIds[0], 1)).toBe(true);
    await tracking(u, r.orderIds[1], { shipped: true });
    expect(await webhook(u, r.orderIds[1], 3)).toBe(true);
    expect(inbox(u).slice(before)).toEqual(["Mary's gift has shipped@1", "Mary's gift has shipped@3"]);
    expect(lastText(u)).toContain("The Reading lamp for Mary's Christmas");
  });

  it("two webhooks for two gifts of a round and a tick at once: each gift is in exactly one email", async () => {
    const u = await newUser();
    const r = await placedRound(u, 2);
    for (const id of r.orderIds) await tracking(u, id, { shipped: true });
    const before = mail.filter((m) => m.to === u.email).length;
    await Promise.all([webhook(u, r.orderIds[0], 1), webhook(u, r.orderIds[1], 1), run(u, 1)]);
    expect(named2(u, before)).toEqual([1, 1]);
  });

  it("a refused email gives both keys back, and the next run sends one email with both", async () => {
    const u = await newUser();
    const r = await placedRound(u, 2);
    for (const id of r.orderIds) await tracking(u, id, { shipped: true });
    held.refuse = true;
    expect(await run(u, 1)).toEqual({ sent: 0 });
    held.refuse = false;
    for (const id of r.orderIds) expect(await sends(r.roundId)).not.toContain(`shipped:${id}`);
    const before = inbox(u).length;
    expect(await run(u, 2)).toEqual({ sent: 1 });
    expect(inbox(u).slice(before)).toEqual(["Mary's gifts have shipped@2"]);
  });

  it("the webhook never tells a store-cancelled or placed gift", async () => {
    const u = await newUser();
    const placed = await placedRound(u);
    await tracking(u, placed.orderId, { shipped: false });
    expect(await webhook(u, placed.orderId, 1)).toBe(false);
    const cancelled = await placedRound(u);
    await tracking(u, cancelled.orderId, { shipped: true });
    await held.pg.query("select concierge.store_cancel_order($1, $2, current_date + 30, 3450)", [u.userId, cancelled.orderId]);
    expect(await webhook(u, cancelled.orderId, 31)).toBe(false);
    expect(await sends(cancelled.roundId)).not.toContain(`shipped:${cancelled.orderId}`);
  });
});
