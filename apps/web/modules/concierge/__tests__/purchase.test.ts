// Approve, place, sweep (ALL-32 Task 6, ALL-30: AC-15 to AC-21, AC-26, AC-28), for card
// buyers: every order goes on the app's Zinc key with the buyer's card (planning 72). Our own
// database is real (local Supabase, E5); only Zinc is faked. Skipped when the local database
// isn't running. The ordering and card switches are shared settings: tests that flip them put
// them back. Exact card fees and caps are card-placing-db.test.ts's; here a cap is checked
// against what was saved and sent.
import { createHmac, randomUUID } from "node:crypto";
import { createClient } from "@supabase/supabase-js";
import { Client } from "pg";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { Database } from "@gifts-af/core";
import { LOCAL_DB, localStack, ownStaleOrders } from "../../../test/local-db";
import { approveAndBuy } from "../purchase/approve";
import { placeAddressHeld, placeHeldForUser, placeRound, sweepStalePlacing } from "../purchase/place";
import type { PurchaseDeps } from "../purchase/store";
import { handleAppZincWebhook } from "../zinc/events";
import { connectKey } from "../zinc/orders";
import { FakeZinc } from "./fake-zinc";


const stack = await localStack({ api: true });
const dbUp = stack !== null;
const supabase = stack?.supabase ?? null;

const APP_KEY = `zn_test_app_${randomUUID()}`;
const APP_SECRET = `zn_whsec_app_${randomUUID()}`;
// Tax is off (a flat 0%) so the caps and budgets here are about the fees; tax is approve-tax-db.test.ts's.
const SHARED: Record<string, string> = { zinc_ordering_enabled: "1", connect_enabled: "1", tax_by_address_enabled: "0", idea_tax_estimate_pct: "0" };
/** The "never more than" a buy page showed: high enough that no test here is refused price_changed. */
const SHOWN = 1_000_000;

// These tests send only order.placed and order.failed, which read no tracking setting.
const noTrackingSetting = async (key: string): Promise<number> => {
  throw new Error(`Unexpected setting ${key}.`);
};

describe.skipIf(!dbUp)("approve, place and sweep (real local database, fake Zinc)", () => {
  let pg: Client;
  const users: string[] = [];
  let zinc: FakeZinc;
  let was: { key: string; value: string }[];
  /** Today's card fee settings, which approve_round checks an order's fees against. */
  let fees: { margin_cents: number; zinc_fee_cents: number; card_fee_bps: number; card_fee_fixed_cents: number };
  const advanceRound = vi.fn<(roundId: string) => Promise<unknown>>(async () => "advanced");

  beforeAll(async () => {
    pg = new Client({ connectionString: LOCAL_DB });
    await pg.connect();
    was = (await pg.query("select key, value from concierge.app_settings where key = any($1)", [Object.keys(SHARED)])).rows;
    const setting = async (key: string) => Number((await pg.query("select value from concierge.app_settings where key = $1", [key])).rows[0].value);
    fees = {
      margin_cents: (await setting("fee_part_ai_cents")) + (await setting("fee_part_running_cents")),
      zinc_fee_cents: await setting("zinc_fee_cents"),
      card_fee_bps: await setting("card_fee_bps"),
      card_fee_fixed_cents: await setting("card_fee_fixed_cents"),
    };
  });
  afterAll(async () => {
    for (const { key, value } of was) await pg.query("update concierge.app_settings set value = $1 where key = $2", [value, key]);
    if (users.length) await pg.query("delete from auth.users where id = any($1::uuid[])", [users]);
    await pg.end();
  });
  beforeEach(async () => {
    // Other test files (placing-race, card-placing-db) also set and restore these shared switches.
    for (const [key, value] of Object.entries(SHARED)) await pg.query("update concierge.app_settings set value = $1 where key = $2", [value, key]);
    zinc = new FakeZinc((key) => key === APP_KEY);
    advanceRound.mockClear();
  });
  afterEach(() => {
    // Every order sent carried the buyer's card: the app's Zinc account must never pay for a gift.
    for (const p of zinc.posts) expect(p.body.payment).toMatchObject({ mode: "connect", payment_method: expect.stringMatching(/^pm_/), customer: expect.stringMatching(/^cus_/) });
  });

  const setSwitch = (on: boolean) =>
    pg.query("update concierge.app_settings set value = $1 where key = 'zinc_ordering_enabled'", [on ? "1" : "0"]);

  const deps = (over: Partial<PurchaseDeps> = {}): PurchaseDeps => ({
    db: ownStaleOrders(createClient<Database>(supabase!.url, supabase!.serviceRoleKey, { auth: { persistSession: false } }), users),
    http: { base: "https://zinc.test", timeoutMs: 1000, fetch: zinc.fetch },
    env: "test",
    now: new Date(),
    settings: { marginPct: 10 },
    advanceRound,
    sleep: async () => {},
    clock: () => 0,
    connectKey: connectKey(APP_KEY),
    ...over,
  });
  /** Zinc's event, through the app's webhook as the route hands it over. */
  const webhook = (body: string) =>
    handleAppZincWebhook(body, createHmac("sha256", APP_SECRET).update(body).digest("hex"), {
      ...deps(),
      secret: APP_SECRET,
      connectKey: connectKey(APP_KEY),
      setting: noTrackingSetting,
    });

  /** Our real database, with one named function failing for one round, like a dropped connection would (or with `err`). */
  function failingRpc(name: string, roundId: string, err: { code: string; message: string } = { code: "XX000", message: "down" }) {
    const real = createClient<Database>(supabase!.url, supabase!.serviceRoleKey, { auth: { persistSession: false } });
    return new Proxy(real, {
      get(target, prop, receiver) {
        if (prop !== "schema") return Reflect.get(target, prop, receiver);
        return (schema: "concierge") => {
          const s = target.schema(schema);
          return new Proxy(s, {
            get(t, p, r) {
              if (p !== "rpc") return Reflect.get(t, p, r);
              return (fn: string, args: Record<string, unknown>) =>
                fn === name && args?.p_round_id === roundId
                  ? Promise.resolve({ data: null, error: err })
                  : (t.rpc as (f: string, a: unknown) => unknown).call(t, fn, args);
            },
          });
        };
      },
    });
  }

  // ─── fixtures ─────────────────────────────────────────────────────────────

  type User = { userId: string };
  /** A buyer with a saved card and phone; `card: false` has neither a card nor paid features. */
  async function newUser(o: { card?: boolean } = {}): Promise<User> {
    const userId = randomUUID();
    users.push(userId);
    await pg.query(
      `insert into auth.users (id, instance_id, aud, role, email, raw_user_meta_data, created_at, updated_at)
       values ($1, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', $2, '{}', now(), now())`,
      [userId, `purchase-${userId}@example.com`],
    );
    const card = o.card ?? true;
    await pg.query(
      `insert into concierge.accounts (user_id, funding_mode, paid_features, buyer_phone, stripe_customer_id, stripe_payment_method_id)
       values ($1, 'connect', $2, '5555550100', $3, $4)`,
      [userId, card, card ? `cus_${userId}` : null, card ? `pm_${userId}` : null],
    );
    return { userId };
  }

  type Round = { roundId: string; personId: string; occasionId: string; ideaIds: string[] };
  async function newRound(
    u: User,
    o: { budget?: number | null; totals?: number[]; listItems?: (string | null)[]; deadlineIn?: number } = {},
  ): Promise<Round> {
    const person = await pg.query(
      `insert into public.people (user_id, name, relationship, recipient_first_name, recipient_last_name, address_line1, city, state, zip, country)
       values ($1, 'Mary', 'friend', 'Mary', 'Allen', '12 Oak St', 'Dayton', 'OH', '45402', 'US') returning id`,
      [u.userId],
    );
    const occasion = await pg.query("insert into concierge.occasions (user_id, person_id, kind) values ($1, $2, 'christmas') returning id", [
      u.userId,
      person.rows[0].id,
    ]);
    const deadlineIn = o.deadlineIn ?? 30;
    const round = await pg.query(
      `insert into concierge.gift_rounds (user_id, person_id, occasion_id, occasion_year, occasion_date, ship_by_deadline, budget_cents, status, next_action_at, heads_up_on)
       values ($1, $2, $3, 2030, current_date + $4::int + 7, current_date + $4::int, $5, 'awaiting_approval', now() + interval '1 day', current_date) returning id`,
      [u.userId, person.rows[0].id, occasion.rows[0].id, deadlineIn, o.budget === undefined ? 10000 : o.budget],
    );
    const roundId = round.rows[0].id as string;
    const ideaIds: string[] = [];
    for (const [i, total] of (o.totals ?? [4200]).entries()) {
      const item = o.listItems?.[i] ?? null;
      // A list idea's person is linked to the item's list, as approve_round requires (AC-30a).
      if (item)
        await pg.query(
          `insert into lists.person_links (person_id, buyer_id, list_id, share_token)
           select $1, $2, l.id, l.share_token from lists.list_items li join lists.lists l on l.id = li.list_id where li.id = $3
           on conflict (person_id) do nothing`,
          [person.rows[0].id, u.userId, item],
        );
      // `total` is the goods; the card charge is worked out from it.
      const idea = await pg.query(
        `insert into concierge.gift_ideas (user_id, round_id, title, product_url, price_cents, est_total_cents, goods_cents, handling_days_max, delivery_days_min, delivery_days_max, rank, source, list_item_id)
         values ($1, $2, 'Gift', 'https://shop.test/pending', $3, $3, $3, 2, 3, 5, $4, $5, $6) returning id`,
        [u.userId, roundId, total, i + 1, item ? "list" : "generated", item],
      );
      const id = idea.rows[0].id as string;
      await pg.query("update concierge.gift_ideas set product_url = $2 where id = $1", [id, urlOf(id)]);
      ideaIds.push(id);
    }
    return { roundId, personId: person.rows[0].id, occasionId: occasion.rows[0].id, ideaIds };
  }
  const urlOf = (ideaId: string) => `https://shop.test/p/${ideaId}`;

  /**
   * Approved the way approveAndBuy does it, then "crashed" before placing: held/retry, lease given back.
   * `cap` is each order's goods cap, with today's card fees. A shared order names the list owner it
   * was approved for (`owner`).
   */
  async function approvedOnly(u: User, r: Round, cap = 4520, source?: "shared" | "own", owner?: string): Promise<void> {
    const claimed = await pg.query("select locked_until::text from concierge.claim_round_now($1, now())", [r.roundId]);
    const lock = claimed.rows[0].locked_until;
    const orders = r.ideaIds.map((id) => ({
      idea_id: id,
      max_price_cents: cap,
      ...fees,
      ship_to: "recipient",
      ...(source ? { address_source: source } : {}),
      ...(owner ? { address_owner_id: owner } : {}),
      address: { recipient_first_name: "Mary", recipient_last_name: "Allen", address_line1: "12 Oak St", city: "Dayton", state: "OH", zip: "45402", country: "US" },
    }));
    await pg.query("select concierge.approve_round($1, $2, $3, $4)", [r.roundId, u.userId, lock, JSON.stringify(orders)]);
    await pg.query("select concierge.release_round($1, $2)", [r.roundId, lock]);
  }

  const orders = async (roundId: string) =>
    (
      await pg.query(
        `select o.id, o.idea_id, o.status, o.hold_reason, o.failure_type, o.resolved, o.max_price_cents, o.max_charge_cents, o.provider_order_id,
                o.total_cents, o.idempotency_key::text as idem
           from concierge.orders o join concierge.gift_ideas i on i.id = o.idea_id
          where o.round_id = $1 order by i.rank, o.created_at, o.id`,
        [roundId],
      )
    ).rows;
  const round = async (roundId: string) =>
    (
      await pg.query(
        "select status::text as status, attention_reason, locked_until, next_action_at <= now() as due from concierge.gift_rounds where id = $1",
        [roundId],
      )
    ).rows[0];

  // ─── approve ──────────────────────────────────────────────────────────────

  it("approves, caps the order above the pick (the margin), and sends it on the app's key with the card (AC-15, AC-16, AC-18)", async () => {
    const u = await newUser();
    const r = await newRound(u);
    const result = await approveAndBuy({ shownMaxCents: SHOWN, userId: u.userId, roundId: r.roundId, ideaIds: r.ideaIds, giftMessage: "Happy holidays" }, deps());
    expect(result).toEqual({ ok: true, status: "ordered", reason: null });
    const [o] = await orders(r.roundId);
    expect(o).toMatchObject({ status: "placing" });
    expect(o.max_price_cents).toBeGreaterThan(4200);
    expect(o.max_charge_cents).toBeGreaterThan(o.max_price_cents);
    expect(o.provider_order_id).toMatch(/^zn_/);
    expect(zinc.posts).toEqual([expect.objectContaining({ ref: o.id, idem: o.idem, maxPrice: o.max_price_cents, url: urlOf(r.ideaIds[0]), city: "Dayton" })]);
    expect(zinc.posts[0].key).toBe(APP_KEY);
    expect(zinc.posts[0].body.payment).toMatchObject({ payment_method: `pm_${u.userId}`, customer: `cus_${u.userId}` });
    expect(await round(r.roundId)).toMatchObject({ status: "ordered", attention_reason: null, locked_until: null });
    expect(advanceRound).not.toHaveBeenCalled();
  });

  it("splits a budget between two picks so the most the card can be charged never passes it (AC-15)", async () => {
    const u = await newUser();
    const r = await newRound(u, { totals: [4200, 5000] });
    await approveAndBuy({ shownMaxCents: SHOWN, userId: u.userId, roundId: r.roundId, ideaIds: r.ideaIds }, deps());
    const [a, b] = await orders(r.roundId);
    expect(a.max_price_cents).toBeGreaterThanOrEqual(4200);
    expect(b.max_price_cents).toBeGreaterThanOrEqual(5000);
    expect(a.max_charge_cents + b.max_charge_cents).toBeLessThanOrEqual(10000);
  });

  it("refuses a pair past the over-budget limit", async () => {
    const u = await newUser();
    const r = await newRound(u, { totals: [6000, 6000] });
    expect(await approveAndBuy({ shownMaxCents: SHOWN, userId: u.userId, roundId: r.roundId, ideaIds: r.ideaIds, overBudgetConfirmed: true }, deps())).toEqual({
      ok: false,
      error: "over_budget",
    });
    expect(await orders(r.roundId)).toHaveLength(0);
  });

  it("refuses an over-budget pair unless confirmed, and refuses without a card (no paid features), writing nothing", async () => {
    const u = await newUser();
    // Whole charges about $102.60 against a $100 budget: over, inside the allowance.
    const r = await newRound(u, { totals: [5000, 4500] });
    expect(await approveAndBuy({ shownMaxCents: SHOWN, userId: u.userId, roundId: r.roundId, ideaIds: r.ideaIds }, deps())).toEqual({ ok: false, error: "needs_confirmation" });
    expect(await orders(r.roundId)).toHaveLength(0);
    expect((await round(r.roundId)).locked_until).toBeNull();
    expect(await approveAndBuy({ shownMaxCents: SHOWN, userId: u.userId, roundId: r.roundId, ideaIds: r.ideaIds, overBudgetConfirmed: true }, deps())).toEqual({
      ok: true,
      status: "ordered",
      reason: null,
    });

    const v = await newUser({ card: false });
    const s = await newRound(v);
    // With the concierge open to everyone, the refusal asks for a card.
    const open = (await pg.query("select value from concierge.app_settings where key = 'concierge_open'")).rows[0]?.value === "1";
    expect(await approveAndBuy({ shownMaxCents: SHOWN, userId: v.userId, roundId: s.roundId, ideaIds: s.ideaIds }, deps())).toEqual({
      ok: false,
      error: open ? "no_card" : "not_allowed",
    });
    expect(await orders(s.roundId)).toHaveLength(0);
    expect(zinc.posts).toHaveLength(2);
  });

  it("a double approve gets busy, and only one set of orders exists (AC-18)", async () => {
    const u = await newUser();
    const r = await newRound(u);
    let open!: () => void;
    zinc.gate = new Promise<void>((res) => (open = res));
    const posted = new Promise<void>((res) => (zinc.onPost = res));
    const first = approveAndBuy({ shownMaxCents: SHOWN, userId: u.userId, roundId: r.roundId, ideaIds: r.ideaIds }, deps());
    await posted;
    const second = await approveAndBuy({ shownMaxCents: SHOWN, userId: u.userId, roundId: r.roundId, ideaIds: r.ideaIds }, deps());
    open();
    expect(second).toEqual({ ok: false, error: "busy" });
    expect(await first).toEqual({ ok: true, status: "ordered", reason: null });
    expect(await orders(r.roundId)).toHaveLength(1);
    expect(zinc.posts).toHaveLength(1);
    // Approving again once it's done is refused, not a second order.
    expect((await approveAndBuy({ shownMaxCents: SHOWN, userId: u.userId, roundId: r.roundId, ideaIds: r.ideaIds }, deps())).ok).toBe(false);
    expect(await orders(r.roundId)).toHaveLength(1);
  });

  it("claims a list pick at approval, and refuses one someone else already claimed (AC-28)", async () => {
    const u = await newUser();
    const owner = await newUser();
    const list = await pg.query("insert into lists.lists (owner_id, title) values ($1, 'List') returning id", [owner.userId]);
    const item = await pg.query("insert into lists.list_items (list_id, position, name, price_cents) values ($1, 0, 'Vase', 4000) returning id", [list.rows[0].id]);
    const taken = await pg.query("insert into lists.list_items (list_id, position, name, price_cents) values ($1, 1, 'Lamp', 4000) returning id", [list.rows[0].id]);
    await pg.query("insert into lists.gift_claims (item_id, claimer_id, claimer_name) values ($1, $2, 'Bea')", [taken.rows[0].id, owner.userId]);

    const r = await newRound(u, { listItems: [item.rows[0].id] });
    expect(await approveAndBuy({ shownMaxCents: SHOWN, userId: u.userId, roundId: r.roundId, ideaIds: r.ideaIds }, deps())).toEqual({ ok: true, status: "ordered", reason: null });
    const claim = await pg.query("select claimer_id, for_order from lists.gift_claims where item_id = $1", [item.rows[0].id]);
    expect(claim.rows[0]).toEqual({ claimer_id: u.userId, for_order: true });

    const s = await newRound(u, { listItems: [taken.rows[0].id] });
    expect(await approveAndBuy({ shownMaxCents: SHOWN, userId: u.userId, roundId: s.roundId, ideaIds: s.ideaIds }, deps())).toEqual({ ok: false, error: "claimed" });
    expect(await orders(s.roundId)).toHaveLength(0);
    expect((await round(s.roundId)).locked_until).toBeNull();
  });

  // ─── the kill switch and the gates ────────────────────────────────────────

  it("with the switch off, holds as paused with no Zinc call and no email; switched on, the next placing sends it (AC-17)", async () => {
    const u = await newUser();
    const r = await newRound(u);
    await setSwitch(false);
    try {
      expect(await approveAndBuy({ shownMaxCents: SHOWN, userId: u.userId, roundId: r.roundId, ideaIds: r.ideaIds }, deps())).toEqual({ ok: true, status: "held", reason: "paused" });
      expect(zinc.calls).toEqual([]);
      expect(advanceRound).not.toHaveBeenCalled();
      expect(await round(r.roundId)).toMatchObject({ status: "needs_attention", attention_reason: "paused", locked_until: null, due: false });
    } finally {
      await setSwitch(true);
    }
    await placeHeldForUser(u.userId, deps());
    expect(zinc.posts).toHaveLength(1);
    expect(await round(r.roundId)).toMatchObject({ status: "ordered" });
  });

  it("no phone by the time it's placed is a setup hold: no Zinc call, and each try that still holds tells the buyer through the engine", async () => {
    const u = await newUser();
    const r = await newRound(u);
    await approvedOnly(u, r);
    await pg.query("update concierge.accounts set buyer_phone = null where user_id = $1", [u.userId]);
    await placeHeldForUser(u.userId, deps());
    expect(zinc.calls).toEqual([]);
    expect(await round(r.roundId)).toMatchObject({ status: "needs_attention", attention_reason: "setup", due: true });
    expect(advanceRound).toHaveBeenCalledWith(r.roundId);
    advanceRound.mockClear();
    await placeHeldForUser(u.userId, deps());
    expect(advanceRound).toHaveBeenCalledWith(r.roundId);
  });

  it("with the app's Zinc key missing, holds as paused with no Zinc call, and alerts the owner", async () => {
    const u = await newUser();
    const r = await newRound(u);
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    try {
      expect(await approveAndBuy({ shownMaxCents: SHOWN, userId: u.userId, roundId: r.roundId, ideaIds: r.ideaIds }, deps({ connectKey: null }))).toEqual({
        ok: true,
        status: "held",
        reason: "paused",
      });
      const alerts = log.mock.calls.map((c) => JSON.parse(String(c[0]))).filter((e) => e.event === "zinc.connect_unauthorized");
      expect(alerts).toEqual([expect.objectContaining({ round_id: r.roundId, reason: "no_key", alert: true })]);
    } finally {
      log.mockRestore();
    }
    expect(zinc.calls).toEqual([]);
  });

  it("after a crash right after approving, the next placing sends it (review focus 6)", async () => {
    const u = await newUser();
    const r = await newRound(u);
    await approvedOnly(u, r);
    expect(await round(r.roundId)).toMatchObject({ status: "needs_attention", attention_reason: "retry" });
    await placeHeldForUser(u.userId, deps());
    expect(zinc.posts).toHaveLength(1);
    expect((await orders(r.roundId))[0].status).toBe("placing");
  });

  it.each([
    // Deleting the person or switching the occasion off closes the round (skip_open_rounds), cancelling the hold.
    ["the person is deleted", "update public.people set deleted_at = now() where id = $1", "person", "cancelled"],
    ["the occasion is switched off", "update concierge.occasions set enabled = false where id = $1", "occasion", "cancelled"],
    ["it is the deadline day", "update concierge.gift_rounds set ship_by_deadline = current_date where id = $1", "round", "held"],
  ] as const)("sends nothing when %s (AC-21)", async (_label, sql, target, after) => {
    const u = await newUser();
    const r = await newRound(u);
    await approvedOnly(u, r);
    await pg.query(sql, [target === "person" ? r.personId : target === "occasion" ? r.occasionId : r.roundId]);
    await placeHeldForUser(u.userId, deps());
    expect(zinc.calls).toEqual([]);
    expect((await orders(r.roundId))[0].status).toBe(after);
  });

  // A saved card is itself paid features, and removing it ends the gift card_needed
  // (card-removed-hold-db.test.ts), so there's no not_allowed hold to show here.
  it("a gift that can no longer arrive in time when it's placed is too_late, not sent", async () => {
    const u = await newUser();
    const r = await newRound(u);
    await approvedOnly(u, r);
    await pg.query("update concierge.gift_ideas set delivery_days_max = 60 where id = $1", [r.ideaIds[0]]);
    await placeHeldForUser(u.userId, deps());
    expect(zinc.calls).toEqual([]);
    expect((await orders(r.roundId))[0]).toMatchObject({ status: "failed", failure_type: "too_late", resolved: false });
    // The customer is told: the round asks for attention with the reason the engine emails.
    expect(await round(r.roundId)).toMatchObject({ status: "needs_attention", attention_reason: "too_late" });
  });

  it("no held rounds means no Zinc call", async () => {
    const u = await newUser();
    await newRound(u);
    await placeHeldForUser(u.userId, deps());
    expect(zinc.calls).toEqual([]);
  });

  // ─── timeouts and the sweep ───────────────────────────────────────────────

  it("a timeout keeps the order placing, the next pick unsent; the sweep settles it and the retry reuses the key (review focus 5)", async () => {
    const u = await newUser();
    const r = await newRound(u, { totals: [4200, 5000] });
    zinc.plan.set(urlOf(r.ideaIds[0]), ["timeout"]);
    expect(await approveAndBuy({ shownMaxCents: SHOWN, userId: u.userId, roundId: r.roundId, ideaIds: r.ideaIds }, deps())).toEqual({
      ok: true,
      status: "held",
      reason: "retry",
      gifts: [
        { orderId: expect.any(String), title: "Gift", status: "held", reason: "unconfirmed" },
        { orderId: expect.any(String), title: "Gift", status: "held", reason: "retry" },
      ],
    });
    const [a, b] = await orders(r.roundId);
    // Every quick retry used the same key; the second pick was never sent.
    expect(zinc.posts.map((p) => p.ref)).toEqual([a.id, a.id, a.id]);
    expect(new Set(zinc.posts.map((p) => p.idem))).toEqual(new Set([a.idem]));
    expect(a).toMatchObject({ status: "placing", provider_order_id: null });
    expect(b).toMatchObject({ status: "held", hold_reason: "retry" });
    expect(await round(r.roundId)).toMatchObject({ status: "needs_attention", attention_reason: "retry", due: false });
    expect(advanceRound).not.toHaveBeenCalled();

    // Zinc did create it after all.
    zinc.orders.set(a.id, {
      id: "zn_late",
      status: "order_placed",
      job_result: { success: true, error: null, error_type: null, error_details: null, estimated_delivery: null, price_components: { subtotal: 4000, shipping: 0, tax: 320, total: 4320, currency: "USD", line_items: null } },
    });
    zinc.posts = [];
    await placeHeldForUser(u.userId, deps());
    expect(zinc.posts).toEqual([expect.objectContaining({ ref: b.id, idem: b.idem })]);

    const later = new Date(Date.now() + 31 * 60_000);
    const orderPlaced = vi.fn(async () => {});
    expect(await sweepStalePlacing(deps({ now: later, orderPlaced }))).toBeGreaterThanOrEqual(1);
    // The buyer gets the "ordered" email (ALL-32 Task 7).
    expect(orderPlaced).toHaveBeenCalledWith(r.roundId);
    const [a2] = await orders(r.roundId);
    // The price Zinc reports comes along, so the real total isn't lost.
    expect(a2).toMatchObject({ status: "placed", provider_order_id: "zn_late", total_cents: 4320 });
    expect(zinc.posts).toHaveLength(1);
  });

  it("the sweep tells the buyer about a failure at once, and a failing email never undoes a settlement", async () => {
    const u = await newUser();
    const r = await newRound(u);
    zinc.plan.set(urlOf(r.ideaIds[0]), ["timeout"]);
    await approveAndBuy({ shownMaxCents: SHOWN, userId: u.userId, roundId: r.roundId, ideaIds: r.ideaIds }, deps());
    const [a] = await orders(r.roundId);
    zinc.orders.set(a.id, { id: "zn_gone", status: "order_failed", job_result: { success: false, error: "Product is currently out of stock", error_type: "out_of_stock", price_components: null, estimated_delivery: null, merchant_order_ids: null } });
    advanceRound.mockClear();
    const later = new Date(Date.now() + 31 * 60_000);
    await sweepStalePlacing(deps({ now: later }));
    expect(advanceRound).toHaveBeenCalledWith(r.roundId);

    const v = await newRound(u);
    zinc.plan.set(urlOf(v.ideaIds[0]), ["timeout"]);
    await approveAndBuy({ shownMaxCents: SHOWN, userId: u.userId, roundId: v.roundId, ideaIds: v.ideaIds }, deps());
    const [b] = await orders(v.roundId);
    zinc.orders.set(b.id, { id: "zn_ok", status: "order_placed", job_result: { success: true, error: null, error_type: null, error_details: null, estimated_delivery: null, price_components: null } });
    const orderPlaced = vi.fn(async () => Promise.reject(new Error("email down")));
    expect(await sweepStalePlacing(deps({ now: later, orderPlaced }))).toBeGreaterThanOrEqual(1);
    expect((await orders(v.roundId))[0]).toMatchObject({ status: "placed" });
  });

  // B1 + N5: a look-up we can't read leaves the order placing (never failed, never resent) and
  // alerts the owner, with the error's kind and code (N3).
  it("a sweep look-up Zinc answers with garbage keeps the order placing and alerts", async () => {
    const u = await newUser();
    const r = await newRound(u);
    zinc.plan.set(urlOf(r.ideaIds[0]), ["timeout"]);
    await approveAndBuy({ shownMaxCents: SHOWN, userId: u.userId, roundId: r.roundId, ideaIds: r.ideaIds }, deps());
    const [a] = await orders(r.roundId);
    zinc.orders.set(a.id, { id: 42 } as never);
    zinc.posts = [];
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    try {
      await sweepStalePlacing(deps({ now: new Date(Date.now() + 31 * 60_000) }));
      const events = log.mock.calls.map((c) => JSON.parse(String(c[0]))).filter((e) => e.order_id === a.id);
      expect(events).toEqual([
        expect.objectContaining({ event: "order.sweep_failed", alert: true, name: "ZincError", kind: "unavailable", code: "malformed_response" }),
      ]);
    } finally {
      log.mockRestore();
    }
    expect((await orders(r.roundId))[0]).toMatchObject({ status: "placing" });
    expect(zinc.posts).toEqual([]);
  });

  it("the sweep never resends: an order Zinc doesn't know is unconfirmed; one still processing is left alone", async () => {
    const u = await newUser();
    const r = await newRound(u, { totals: [4200, 5000] });
    zinc.plan.set(urlOf(r.ideaIds[0]), ["timeout"]);
    zinc.plan.set(urlOf(r.ideaIds[1]), ["ok"]);
    await approveAndBuy({ shownMaxCents: SHOWN, userId: u.userId, roundId: r.roundId, ideaIds: r.ideaIds }, deps());
    await placeHeldForUser(u.userId, deps());
    const [a, b] = await orders(r.roundId);
    expect(a.status).toBe("placing");
    expect(b.status).toBe("placing");
    zinc.posts = [];

    const later = new Date(Date.now() + 31 * 60_000);
    await sweepStalePlacing(deps({ now: later }));
    const [a2, b2] = await orders(r.roundId);
    expect(a2.status).toBe("unconfirmed");
    expect(b2.status).toBe("placing");
    expect(zinc.posts).toEqual([]);
    expect(await round(r.roundId)).toMatchObject({ status: "needs_attention", attention_reason: "unconfirmed" });
  });

  // ─── caps, addresses, rejections ──────────────────────────────────────────

  it("the cap re-check after a budget raise stays at the saved cap, without throwing (AC-21)", async () => {
    const u = await newUser();
    const r = await newRound(u);
    await approvedOnly(u, r);
    await pg.query("update concierge.gift_rounds set budget_cents = 50000 where id = $1", [r.roundId]);
    await placeHeldForUser(u.userId, deps());
    expect(zinc.posts).toEqual([expect.objectContaining({ maxPrice: 4520 })]);
  });

  it("the cap re-check lowers a cap above what the round now allows (AC-21)", async () => {
    const u = await newUser();
    const r = await newRound(u);
    await approvedOnly(u, r, 9000);
    await placeHeldForUser(u.userId, deps());
    const cap = (await orders(r.roundId))[0].max_price_cents;
    // Lowered to the pick plus the margin, worked out with the fees it was approved with.
    expect(cap).toBeLessThan(9000);
    expect(cap).toBeGreaterThan(4200);
    expect(zinc.posts).toEqual([expect.objectContaining({ maxPrice: cap })]);
  });

  it("an address removed holds as address and sends nothing; a valid one saved, it ships there (AC-21)", async () => {
    const u = await newUser();
    const r = await newRound(u);
    await approvedOnly(u, r);
    await pg.query("update public.people set address_line1 = null, city = null where id = $1", [r.personId]);
    await placeHeldForUser(u.userId, deps());
    expect(zinc.calls).toEqual([]);
    expect(await round(r.roundId)).toMatchObject({ status: "needs_attention", attention_reason: "address", due: true });

    await pg.query("update public.people set address_line1 = '9 Elm St', city = 'Columbus' where id = $1", [r.personId]);
    // S4: neither the daily retry nor another way in places an address hold...
    await placeHeldForUser(u.userId, deps());
    expect(zinc.calls).toEqual([]);
    // ...only saving that person's address does.
    await placeAddressHeld(u.userId, r.personId, deps());
    expect(zinc.posts).toEqual([expect.objectContaining({ city: "Columbus" })]);
    const snap = await pg.query("select address_line1, city from concierge.order_addresses where order_id = $1", [(await orders(r.roundId))[0].id]);
    expect(snap.rows[0]).toEqual({ address_line1: "9 Elm St", city: "Columbus" });
  });

  it("fix_address from a webhook, then the address saved: the replacement is placed (AC-26)", async () => {
    const u = await newUser();
    const r = await newRound(u);
    await approveAndBuy({ shownMaxCents: SHOWN, userId: u.userId, roundId: r.roundId, ideaIds: r.ideaIds }, deps());
    const [first] = await orders(r.roundId);
    const body = JSON.stringify({ event: "order.failed", order_id: first.provider_order_id, data: { error_type: "invalid_shipping_address" } });
    expect(await webhook(body)).toEqual({ status: 200 });
    expect(await round(r.roundId)).toMatchObject({ status: "needs_attention", attention_reason: "address" });

    await pg.query("update public.people set address_line1 = '9 Elm St' where id = $1", [r.personId]);
    zinc.posts = [];
    await placeAddressHeld(u.userId, r.personId, deps());
    const [, replacement] = await orders(r.roundId);
    expect(replacement.status).toBe("placing");
    expect(zinc.posts).toEqual([expect.objectContaining({ ref: replacement.id, idem: replacement.idem })]);
    expect(replacement.idem).not.toBe(first.idem);
  });

  // ─── a list owner's shared address (ALL-112, T61) ─────────────────────────

  /** A list owner sharing `address`, and the round's person linked through their current share link. */
  async function shareWith(r: Round, buyer: User, address: Record<string, string> = {}): Promise<string> {
    const owner = await newUser();
    await pg.query(
      `insert into public.account_addresses (user_id, recipient_first_name, recipient_last_name, address_line1, city, state, zip, share_for_gifts)
       values ($1, $2, $3, $4, $5, $6, $7, true)`,
      [
        owner.userId,
        address.first ?? "Sam",
        address.last ?? "Rivera",
        address.line1 ?? "44 Shared St",
        address.city ?? "Akron",
        address.state ?? "OH",
        address.zip ?? "44301",
      ],
    );
    const list = await pg.query("insert into lists.lists (owner_id, title) values ($1, 'Birthday') returning id, share_token", [owner.userId]);
    await pg.query("insert into lists.person_links (person_id, buyer_id, list_id, share_token) values ($1, $2, $3, $4)", [
      r.personId,
      buyer.userId,
      list.rows[0].id,
      list.rows[0].share_token,
    ]);
    await pg.query("update public.people set linked_user_id = $2 where id = $1", [r.personId, owner.userId]);
    return owner.userId;
  }
  const stopSharing = (owner: string) => pg.query("update public.account_addresses set share_for_gifts = false where user_id = $1", [owner]);
  const orderDetail = async (orderId: string) =>
    (
      await pg.query(
        `select o.status, o.failure_type, o.resolved, o.ship_city, o.ship_state, o.address_source, o.address_owner_id,
                (select count(*)::int from concierge.order_addresses x where x.order_id = o.id) as snapshots
           from concierge.orders o where o.id = $1`,
        [orderId],
      )
    ).rows[0];

  it("approving records whether the address was shared or the buyer's own, and whose it was (AC-1)", async () => {
    const u = await newUser();
    const shared = await newRound(u);
    const owner = await shareWith(shared, u);
    await approveAndBuy({ shownMaxCents: SHOWN, userId: u.userId, roundId: shared.roundId, ideaIds: shared.ideaIds }, deps());
    expect(await orderDetail((await orders(shared.roundId))[0].id)).toMatchObject({
      address_source: "shared",
      address_owner_id: owner,
      ship_city: "Akron",
    });

    const own = await newRound(u);
    await approveAndBuy({ shownMaxCents: SHOWN, userId: u.userId, roundId: own.roundId, ideaIds: own.ideaIds }, deps());
    expect(await orderDetail((await orders(own.roundId))[0].id)).toMatchObject({ address_source: "own", address_owner_id: null, ship_city: "Dayton" });
  });

  it("a relink between reading the shared address and approving is busy, and writes nothing (AC-1)", async () => {
    const u = await newUser();
    const r = await newRound(u);
    await shareWith(r, u);
    // The buyer relinks the person to another owner's list right after the approval read the address.
    const real = deps().db;
    const racing = new Proxy(real, {
      get(target, prop, receiver) {
        if (prop !== "rpc") return Reflect.get(target, prop, receiver);
        return async (fn: string, args: Record<string, unknown>) => {
          const res = await (target.rpc as (f: string, a: unknown) => PromiseLike<unknown>).call(target, fn, args);
          if (fn === "shared_address_for_person") {
            await pg.query("delete from lists.person_links where person_id = $1", [r.personId]);
            await shareWith(r, u, { city: "Toledo" });
          }
          return res;
        };
      },
    });

    expect(await approveAndBuy({ shownMaxCents: SHOWN, userId: u.userId, roundId: r.roundId, ideaIds: r.ideaIds }, deps({ db: racing }))).toEqual({
      ok: false,
      error: "busy",
    });
    expect(zinc.posts).toEqual([]);
    expect(await orders(r.roundId)).toEqual([]);
  });

  it("sharing stopped after approval: nothing ships to the buyer's hidden entry, and the order ends (AC-3)", async () => {
    const u = await newUser();
    const r = await newRound(u);
    const owner = await shareWith(r, u);
    await approvedOnly(u, r, 4520, "shared", owner);
    await stopSharing(owner);

    await placeHeldForUser(u.userId, deps());

    expect(zinc.posts).toEqual([]);
    expect(await orderDetail((await orders(r.roundId))[0].id)).toEqual({
      status: "failed",
      failure_type: "address_withdrawn",
      resolved: false,
      ship_city: "",
      ship_state: "",
      address_source: "shared",
      address_owner_id: owner,
      snapshots: 0,
    });
    expect(await round(r.roundId)).toMatchObject({ status: "needs_attention", attention_reason: "failed" });
    const own = await pg.query("select address_line1 from public.people where id = $1", [r.personId]);
    expect(own.rows[0].address_line1).toBe("12 Oak St");
  });

  it("ends the order the same way when the buyer has no address of their own (AC-3)", async () => {
    const u = await newUser();
    const r = await newRound(u);
    const owner = await shareWith(r, u);
    await approvedOnly(u, r, 4520, "shared", owner);
    await pg.query("update public.people set address_line1 = null, city = null where id = $1", [r.personId]);
    await pg.query("delete from public.account_addresses where user_id = $1", [owner]);

    await placeHeldForUser(u.userId, deps());

    expect(zinc.posts).toEqual([]);
    expect((await orders(r.roundId))[0]).toMatchObject({ status: "failed", failure_type: "address_withdrawn" });
  });

  it("ends an order held as paused too, not only one waiting to retry (AC-3)", async () => {
    const u = await newUser();
    const r = await newRound(u);
    const owner = await shareWith(r, u);
    await approvedOnly(u, r, 4520, "shared", owner);
    await pg.query("select concierge.hold_orders($1, 'paused')", [r.roundId]);
    expect(await round(r.roundId)).toMatchObject({ attention_reason: "paused" });
    await stopSharing(owner);

    await placeHeldForUser(u.userId, deps());

    expect(zinc.posts).toEqual([]);
    expect((await orders(r.roundId))[0]).toMatchObject({ status: "failed", failure_type: "address_withdrawn" });
  });

  it("ends every held pick together, so none is left waiting (AC-3)", async () => {
    const u = await newUser();
    const r = await newRound(u, { totals: [2000, 2000] });
    const owner = await shareWith(r, u);
    await approvedOnly(u, r, 2100, "shared", owner);
    await stopSharing(owner);

    await placeHeldForUser(u.userId, deps());

    expect(zinc.posts).toEqual([]);
    const all = await orders(r.roundId);
    expect(all.map((o) => o.failure_type)).toEqual(["address_withdrawn", "address_withdrawn"]);
    for (const o of all) expect((await orderDetail(o.id)).snapshots).toBe(0);
  });

  it("a shared address that fails the format check ends the order, even with a good own entry (AC-4)", async () => {
    const u = await newUser();
    const r = await newRound(u);
    const owner = await shareWith(r, u, { state: "Ohio" });
    await approvedOnly(u, r, 4520, "shared", owner);

    await placeHeldForUser(u.userId, deps());

    expect(zinc.posts).toEqual([]);
    expect((await orders(r.roundId))[0]).toMatchObject({ status: "failed", failure_type: "address_withdrawn" });
  });

  it("the owner changed their address while still sharing: it places to the new one (AC-6)", async () => {
    const u = await newUser();
    const r = await newRound(u);
    const owner = await shareWith(r, u);
    await approvedOnly(u, r, 4520, "shared", owner);
    await pg.query("update public.account_addresses set city = 'Toledo' where user_id = $1", [owner]);

    await placeHeldForUser(u.userId, deps());

    expect(zinc.posts).toEqual([expect.objectContaining({ city: "Toledo" })]);
    expect(await orderDetail((await orders(r.roundId))[0].id)).toMatchObject({ status: "placing", address_source: "shared" });
  });

  it("the owner started sharing after approval: it places there, and the source follows (AC-7)", async () => {
    const u = await newUser();
    const r = await newRound(u);
    await approvedOnly(u, r, 4520, "own");
    const owner = await shareWith(r, u);

    await placeHeldForUser(u.userId, deps());

    expect(zinc.posts).toEqual([expect.objectContaining({ city: "Akron" })]);
    expect(await orderDetail((await orders(r.roundId))[0].id)).toMatchObject({ status: "placing", address_source: "shared", address_owner_id: owner });
  });

  it("a pick already placed is untouched when the other one ends (AC-16)", async () => {
    const u = await newUser();
    const r = await newRound(u, { totals: [2000, 2000] });
    const owner = await shareWith(r, u);
    await approvedOnly(u, r, 2100, "shared", owner);
    const [first, second] = await orders(r.roundId);
    await pg.query("update concierge.orders set status = 'placed', hold_reason = null where id = $1", [first.id]);
    await pg.query("select concierge.reconcile_round($1)", [r.roundId]);
    await stopSharing(owner);

    await placeHeldForUser(u.userId, deps());

    expect(zinc.posts).toEqual([]);
    expect(await orderDetail(first.id)).toMatchObject({ status: "placed", ship_city: "Dayton", snapshots: 1 });
    expect(await orderDetail(second.id)).toMatchObject({ status: "failed", failure_type: "address_withdrawn" });
  });

  it("an order with no recorded source, and nothing shared, places to the buyer's address as before (AC-14)", async () => {
    const u = await newUser();
    const r = await newRound(u);
    await approvedOnly(u, r);

    await placeHeldForUser(u.userId, deps());

    expect(zinc.posts).toEqual([expect.objectContaining({ city: "Dayton" })]);
  });

  // Zinc's docs: an invalid address fails at once on the POST, as `invalid_shipping_address`.
  it("Zinc rejecting a shared address at once on the POST ends the order, with no replacement (AC-8)", async () => {
    const u = await newUser();
    const r = await newRound(u);
    await shareWith(r, u);
    zinc.plan.set(urlOf(r.ideaIds[0]), [{ status: 400, code: "invalid_shipping_address" }]);

    await approveAndBuy({ shownMaxCents: SHOWN, userId: u.userId, roundId: r.roundId, ideaIds: r.ideaIds }, deps());

    expect(zinc.posts).toHaveLength(1);
    const all = await orders(r.roundId);
    expect(all).toHaveLength(1);
    expect(all[0]).toMatchObject({ status: "failed", failure_type: "address_rejected", resolved: false });
    expect(await round(r.roundId)).toMatchObject({ status: "needs_attention", attention_reason: "failed" });
  });

  it("Zinc rejecting a shared address by webhook ends the order, with no replacement (AC-8)", async () => {
    const u = await newUser();
    const r = await newRound(u);
    await shareWith(r, u);
    await approveAndBuy({ shownMaxCents: SHOWN, userId: u.userId, roundId: r.roundId, ideaIds: r.ideaIds }, deps());
    const [first] = await orders(r.roundId);
    const body = JSON.stringify({ event: "order.failed", order_id: first.provider_order_id, data: { error_type: "invalid_shipping_address" } });

    expect(await webhook(body)).toEqual({ status: 200 });

    const all = await orders(r.roundId);
    expect(all).toHaveLength(1);
    expect(all[0]).toMatchObject({ status: "failed", failure_type: "address_rejected", resolved: false });
    expect(await round(r.roundId)).toMatchObject({ status: "needs_attention", attention_reason: "failed" });
  });

  // S10: saving one person's address places only that person's address holds.
  it("saving an address places only that person's address holds, nothing else the buyer has held", async () => {
    const u = await newUser();
    const mine = await newRound(u);
    const other = await newRound(u);
    const ready = await newRound(u);
    for (const r of [mine, other, ready]) await approvedOnly(u, r);
    for (const r of [mine, other]) await pg.query("update public.people set address_line1 = null where id = $1", [r.personId]);
    await placeHeldForUser(u.userId, deps());
    expect(zinc.posts).toEqual([expect.objectContaining({ ref: (await orders(ready.roundId))[0].id })]);
    for (const r of [mine, other]) expect(await round(r.roundId)).toMatchObject({ attention_reason: "address" });
    // Another gift held for a retry, to show saving an address doesn't place it.
    const third = await newRound(u);
    await approvedOnly(u, third);
    zinc.posts = [];

    for (const r of [mine, other]) await pg.query("update public.people set address_line1 = '9 Elm St' where id = $1", [r.personId]);
    await placeAddressHeld(u.userId, mine.personId, deps());
    expect(zinc.posts).toEqual([expect.objectContaining({ ref: (await orders(mine.roundId))[0].id })]);
    expect(await round(other.roundId)).toMatchObject({ attention_reason: "address" });
    expect(await round(third.roundId)).toMatchObject({ status: "needs_attention", attention_reason: "retry" });
  });

  it("a synchronous 4xx fails the order as rejected", async () => {
    const u = await newUser();
    const r = await newRound(u);
    zinc.plan.set(urlOf(r.ideaIds[0]), [{ status: 400, code: "invalid_product" }]);
    expect(await approveAndBuy({ shownMaxCents: SHOWN, userId: u.userId, roundId: r.roundId, ideaIds: r.ideaIds }, deps())).toEqual({ ok: true, status: "failed", reason: "failed" });
    expect(zinc.posts).toHaveLength(1);
    expect((await orders(r.roundId))[0]).toMatchObject({ status: "failed", failure_type: "failed" });
    expect(await round(r.roundId)).toMatchObject({ status: "needs_attention", attention_reason: "failed" });
    // The customer is always told about a failure too.
    expect(advanceRound).toHaveBeenCalledWith(r.roundId);
  });

  // ─── what each gift came to ───────────────────────────────────────────────

  describe("the result says what happened to each gift of several", () => {
    async function buyTwo(plan: (r: Round) => void, totals = [4200, 5000]) {
      const u = await newUser();
      const r = await newRound(u, { totals });
      for (const [i, id] of r.ideaIds.entries()) await pg.query("update concierge.gift_ideas set title = $2 where id = $1", [id, `Gift ${i + 1}`]);
      plan(r);
      const result = await approveAndBuy({ shownMaxCents: SHOWN, userId: u.userId, roundId: r.roundId, ideaIds: r.ideaIds }, deps());
      return { result, ids: (await orders(r.roundId)).map((o) => o.id as string) };
    }
    const reject = (r: Round, i: number, code: string) => void zinc.plan.set(urlOf(r.ideaIds[i]), [{ status: 400, code }]);
    const row = (orderId: string, n: number, status: string, reason: string | null) => ({ orderId, title: `Gift ${n}`, status, reason });

    it("failed + ordered", async () => {
      const { result, ids } = await buyTwo((r) => reject(r, 0, "out_of_stock"));
      expect(result).toEqual({
        ok: true,
        status: "failed",
        reason: "out_of_stock",
        gifts: [row(ids[0], 1, "failed", "out_of_stock"), row(ids[1], 2, "ordered", null)],
      });
    });

    it("failed + held: one Zinc never answered about", async () => {
      const { result, ids } = await buyTwo((r) => {
        reject(r, 0, "out_of_stock");
        zinc.plan.set(urlOf(r.ideaIds[1]), ["timeout"]);
      });
      expect(result).toMatchObject({ status: "failed", gifts: [row(ids[0], 1, "failed", "out_of_stock"), row(ids[1], 2, "held", "unconfirmed")] });
    });

    it("two failed, each with its own reason", async () => {
      const { result, ids } = await buyTwo((r) => {
        reject(r, 0, "out_of_stock");
        reject(r, 1, "max_price_exceeded");
      });
      expect(result).toMatchObject({ status: "failed", gifts: [row(ids[0], 1, "failed", "out_of_stock"), row(ids[1], 2, "failed", "price_up")] });
    });

    it("ordered + one Zinc never answered about: not called ordered", async () => {
      const { result, ids } = await buyTwo((r) => void zinc.plan.set(urlOf(r.ideaIds[1]), ["timeout"]));
      expect(result).toMatchObject({ status: "ordered", gifts: [row(ids[0], 1, "ordered", null), row(ids[1], 2, "held", "unconfirmed")] });
    });

    /** The read of what each gift came to fails once the orders are saved; nothing else does. */
    function failingGifts() {
      const real = deps().db;
      return new Proxy(real, {
        get(target, prop, receiver) {
          if (prop !== "schema") return Reflect.get(target, prop, receiver);
          return (schema: "concierge") =>
            new Proxy(target.schema(schema), {
              get(t, p, r2) {
                if (p !== "from") return Reflect.get(t, p, r2);
                return (table: string) =>
                  table !== "orders"
                    ? t.from(table as "orders")
                    : new Proxy(t.from("orders"), {
                        get(q, k) {
                          if (k !== "select") return Reflect.get(q, k);
                          return (cols: string) => {
                            if (cols.includes("gift_ideas")) throw new Error("down");
                            return q.select(cols as "*");
                          };
                        },
                      });
              },
            });
        },
      }) as PurchaseDeps["db"];
    }

    it("a purchase never throws because that read failed: several are unknown, one keeps its own words", async () => {
      const u = await newUser();
      const two = await newRound(u, { totals: [4200, 5000] });
      reject(two, 0, "out_of_stock");
      expect(await approveAndBuy({ shownMaxCents: SHOWN, userId: u.userId, roundId: two.roundId, ideaIds: two.ideaIds }, deps({ db: failingGifts() }))).toEqual({
        ok: true,
        status: "failed",
        reason: "out_of_stock",
        gifts: "unknown",
      });
      const one = await newRound(u);
      reject(one, 0, "out_of_stock");
      expect(await approveAndBuy({ shownMaxCents: SHOWN, userId: u.userId, roundId: one.roundId, ideaIds: one.ideaIds }, deps({ db: failingGifts() }))).toEqual({
        ok: true,
        status: "failed",
        reason: "out_of_stock",
      });
    });

    it("what changed while the buyer was told: all ordered is ordered, and one left speaks for itself", async () => {
      // The second pick fails, so the buyer is told (advanceRound); `sql` changes things meanwhile.
      const settle = async (sql: string) => {
        const u = await newUser();
        const r = await newRound(u, { totals: [4200, 5000] });
        zinc.plan.set(urlOf(r.ideaIds[1]), [{ status: 400, code: "out_of_stock" }]);
        return approveAndBuy(
          { shownMaxCents: SHOWN, userId: u.userId, roundId: r.roundId, ideaIds: r.ideaIds },
          deps({ advanceRound: async () => pg.query(sql, [r.roundId]) }),
        );
      };
      expect(
        await settle(
          "update concierge.orders set status = 'placing', failure_type = null, provider_order_id = 'zn_x' || id where round_id = $1 and status = 'failed'",
        ),
      ).toEqual({
        ok: true,
        status: "ordered",
        reason: null,
      });
      expect(await settle("update concierge.orders set status = 'cancelled', hold_reason = null where round_id = $1 and status = 'placing'")).toEqual({
        ok: true,
        status: "failed",
        reason: "out_of_stock",
      });
      expect(await settle("update concierge.orders set status = 'failed', failure_type = 'out_of_stock', hold_reason = null, resolved = (idea_id in (select id from concierge.gift_ideas where rank = 1)) where round_id = $1")).toEqual({
        ok: true,
        status: "failed",
        reason: "out_of_stock",
      });
    });

    it("all ordered, or one gift: no list", async () => {
      expect((await buyTwo(() => {})).result).toEqual({ ok: true, status: "ordered", reason: null });
      const one = await buyTwo((r) => reject(r, 0, "out_of_stock"), [4200]);
      expect(one.result).toEqual({ ok: true, status: "failed", reason: "out_of_stock" });
    });
  });

  it("a gift that can't arrive in time at approval is too_late, not sent, and the buyer is told", async () => {
    const u = await newUser();
    const r = await newRound(u);
    await pg.query("update concierge.gift_ideas set delivery_days_max = 60 where id = $1", [r.ideaIds[0]]);
    expect(await approveAndBuy({ shownMaxCents: SHOWN, userId: u.userId, roundId: r.roundId, ideaIds: r.ideaIds }, deps())).toEqual({
      ok: true,
      status: "failed",
      reason: "too_late",
    });
    expect(zinc.calls).toEqual([]);
    expect(advanceRound).toHaveBeenCalledWith(r.roundId);
  });

  it("with no delivery range saved, the schedule's worst case decides: too late near the date is never sent", async () => {
    const u = await newUser();
    const r = await newRound(u, { deadlineIn: 1 });
    // The occasion is two days out; nothing saved says how fast the gift ships.
    await pg.query("update concierge.gift_rounds set occasion_date = current_date + 2 where id = $1", [r.roundId]);
    await pg.query("update concierge.gift_ideas set handling_days_max = null, delivery_days_max = null where id = $1", [r.ideaIds[0]]);
    await approvedOnly(u, r);
    await placeHeldForUser(u.userId, deps());
    expect(zinc.calls).toEqual([]);
    expect((await orders(r.roundId))[0]).toMatchObject({ status: "failed", failure_type: "too_late" });

    // Far enough out, the same null range is fine.
    const far = await newRound(u);
    await pg.query("update concierge.gift_ideas set handling_days_max = null, delivery_days_max = null where id = $1", [far.ideaIds[0]]);
    await approvedOnly(u, far);
    await placeHeldForUser(u.userId, deps());
    expect(zinc.posts).toHaveLength(1);
  });

  it("placeHeldForUser: one round failing doesn't stop the next", async () => {
    const u = await newUser();
    const first = await newRound(u, { deadlineIn: 20 });
    const second = await newRound(u, { deadlineIn: 25 });
    await approvedOnly(u, first);
    await approvedOnly(u, second);
    await placeHeldForUser(u.userId, deps({ db: failingRpc("begin_placing", first.roundId) }));
    expect(zinc.posts.map((p) => p.ref)).toEqual([(await orders(second.roundId))[0].id]);
    // The failed round's lease was given back.
    expect((await round(first.roundId)).locked_until).toBeNull();
  });

  it("placeHeldForUser: one time budget across rounds; once spent, no new round is claimed", async () => {
    const u = await newUser();
    const first = await newRound(u, { deadlineIn: 20 });
    const second = await newRound(u, { deadlineIn: 25 });
    await approvedOnly(u, first);
    await approvedOnly(u, second);
    let t = 0;
    zinc.onPost = () => {
      t += 60_000;
    };
    await placeHeldForUser(u.userId, deps({ clock: () => t }));
    expect(zinc.posts.map((p) => p.ref)).toEqual([(await orders(first.roundId))[0].id]);
    expect(await round(second.roundId)).toMatchObject({ attention_reason: "retry", locked_until: null });
    expect((await orders(second.roundId))[0].status).toBe("held");
  });

  it("stops starting POSTs once the time budget is spent; the rest wait unsent", async () => {
    const u = await newUser();
    const r = await newRound(u, { totals: [4200, 5000] });
    let t = 0;
    zinc.onPost = () => {
      t += 60_000;
    };
    await approveAndBuy({ shownMaxCents: SHOWN, userId: u.userId, roundId: r.roundId, ideaIds: r.ideaIds }, deps({ clock: () => t }));
    const [a, b] = await orders(r.roundId);
    expect(zinc.posts.map((p) => p.ref)).toEqual([a.id]);
    expect(b).toMatchObject({ status: "held", hold_reason: "retry" });
  });

  it("placeRound needs the lease", async () => {
    const u = await newUser();
    const r = await newRound(u);
    await approvedOnly(u, r);
    expect(await placeRound(r.roundId, new Date(), deps())).toBe("not_ready");
    expect(zinc.calls).toEqual([]);
  });

  // ─── the approval screen (ALL-29) ─────────────────────────────────────────

  const ORDERED = { ok: true, status: "ordered", reason: null };
  const destination = async (orderId: string) =>
    (
      await pg.query(
        `select o.ship_to, o.address_source, o.ship_city, x.address_line1, x.city
           from concierge.orders o left join concierge.order_addresses x on x.order_id = o.id where o.id = $1`,
        [orderId],
      )
    ).rows[0];

  /**
   * Runs `run` while taking the round's lease also sets its budget to `cents`: the read before the
   * lease sees the old budget, the lease itself the new one (S7). Both creates are inside the try,
   * so a failed second create still drops the first.
   */
  async function budgetSetByLease<T>(roundId: string, cents: number, run: () => Promise<T>): Promise<T> {
    const tag = `test_budget_${roundId.replace(/-/g, "")}`;
    try {
      await pg.query(`create function public.${tag}() returns trigger language plpgsql as $$ begin new.budget_cents := ${cents}; return new; end $$`);
      await pg.query(
        `create trigger ${tag} before update of locked_until on concierge.gift_rounds for each row
         when (new.id = '${roundId}' and new.locked_until is not null) execute function public.${tag}()`,
      );
      return await run();
    } finally {
      await pg.query(`drop trigger if exists ${tag} on concierge.gift_rounds`);
      await pg.query(`drop function if exists public.${tag}()`);
    }
  }

  it("a budget set while approveAndBuy takes the lease caps the order at the new budget", async () => {
    const u = await newUser();
    const r = await newRound(u, { budget: null });
    expect(await budgetSetByLease(r.roundId, 5000, () => approveAndBuy({ shownMaxCents: SHOWN, userId: u.userId, roundId: r.roundId, ideaIds: r.ideaIds }, deps()))).toEqual(
      ORDERED,
    );
    // Within a 5000 budget the cap is the pick plus the margin; with no budget it would be the pick (4200) alone.
    const [o] = await orders(r.roundId);
    expect(o.max_price_cents).toBeGreaterThan(4200);
    expect(o.max_charge_cents).toBeLessThanOrEqual(5000);
    expect(zinc.posts).toEqual([expect.objectContaining({ maxPrice: o.max_price_cents })]);
  });

  it("a second tab after the buy went through says already ordered, not replaced", async () => {
    const u = await newUser();
    const r = await newRound(u);
    const buy = () => approveAndBuy({ shownMaxCents: SHOWN, userId: u.userId, roundId: r.roundId, ideaIds: r.ideaIds }, deps());
    expect(await buy()).toEqual(ORDERED);
    expect(await buy()).toEqual({ ok: false, error: "already_ordered" });

    // Held (ordering paused), so the round can still be leased.
    const v = await newUser();
    const s = await newRound(v);
    const buyHeld = () => approveAndBuy({ shownMaxCents: SHOWN, userId: v.userId, roundId: s.roundId, ideaIds: s.ideaIds }, deps());
    await setSwitch(false);
    try {
      expect(await buyHeld()).toEqual({ ok: true, status: "held", reason: "paused" });
      expect(await buyHeld()).toEqual({ ok: false, error: "already_ordered" });
    } finally {
      await setSwitch(true);
    }
    expect(await orders(r.roundId)).toHaveLength(1);
    expect(await orders(s.roundId)).toHaveLength(1);
  });

  it("approve_round's lease not held is busy, and each refusal's word is logged", async () => {
    const u = await newUser();
    const r = await newRound(u);
    const refused = (message: string) =>
      approveAndBuy(
        { shownMaxCents: SHOWN, userId: u.userId, roundId: r.roundId, ideaIds: r.ideaIds },
        deps({ db: failingRpc("approve_round", r.roundId, { code: "P0001", message }) }),
      );
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    try {
      expect(await refused("approve_round: lease not held")).toEqual({ ok: false, error: "busy" });
      expect(await refused("approve_round: past the ship-by deadline")).toEqual({ ok: false, error: "not_open" });
      const reasons = log.mock.calls
        .map((c) => JSON.parse(String(c[0])))
        .filter((e) => e.event === "order.approve_refused" && e.round_id === r.roundId)
        .map((e) => e.reason);
      expect(reasons).toEqual(["lease not held", "past the ship-by deadline"]);
    } finally {
      log.mockRestore();
    }
    expect(await orders(r.roundId)).toHaveLength(0);
  });

  it("a budget that tightens below the pick while approveAndBuy takes the lease asks to confirm and buys nothing", async () => {
    const u = await newUser();
    // The pick is 4200 (about 4530 charged): within 10000 before the lease, over a 4100 budget (inside the 15% allowance) after.
    const r = await newRound(u, { budget: 10000 });
    expect(await budgetSetByLease(r.roundId, 4100, () => approveAndBuy({ shownMaxCents: SHOWN, userId: u.userId, roundId: r.roundId, ideaIds: r.ideaIds }, deps()))).toEqual({
      ok: false,
      error: "needs_confirmation",
    });
    expect(await orders(r.roundId)).toHaveLength(0);
    expect(zinc.posts).toEqual([]);
  });

  it("ships to the buyer's own address when asked", async () => {
    const u = await newUser();
    const r = await newRound(u);
    await pg.query(
      `insert into public.account_addresses (user_id, recipient_first_name, recipient_last_name, address_line1, city, state, zip)
       values ($1, 'Bo', 'Buyer', '5 Home Rd', 'Columbus', 'OH', '43215')`,
      [u.userId],
    );
    expect(await approveAndBuy({ shownMaxCents: SHOWN, userId: u.userId, roundId: r.roundId, ideaIds: r.ideaIds, shipTo: { kind: "buyer" } }, deps())).toEqual(ORDERED);
    const [o] = await orders(r.roundId);
    expect(await destination(o.id)).toEqual({ ship_to: "buyer", address_source: "own", ship_city: "Columbus", address_line1: "5 Home Rd", city: "Columbus" });
    expect(zinc.posts).toEqual([expect.objectContaining({ city: "Columbus" })]);

    // No address of their own: nothing is approved.
    const v = await newUser();
    const s = await newRound(v);
    expect(await approveAndBuy({ shownMaxCents: SHOWN, userId: v.userId, roundId: s.roundId, ideaIds: s.ideaIds, shipTo: { kind: "buyer" } }, deps())).toEqual({
      ok: false,
      error: "no_address",
    });
    expect(await orders(s.roundId)).toHaveLength(0);
  });

  it("another address is saved to the person when asked", async () => {
    const u = await newUser();
    const r = await newRound(u);
    const address = { firstName: "Ann", lastName: "Lee", line1: "7 Lake Ave", line2: null, city: "Toledo", state: "OH", zip: "43604" };
    expect(
      await approveAndBuy({ shownMaxCents: SHOWN, userId: u.userId, roundId: r.roundId, ideaIds: r.ideaIds, shipTo: { kind: "other", address, saveToPerson: true } }, deps()),
    ).toEqual(ORDERED);
    const [o] = await orders(r.roundId);
    expect(await destination(o.id)).toEqual({ ship_to: "other", address_source: "own", ship_city: "Toledo", address_line1: "7 Lake Ave", city: "Toledo" });
    expect(zinc.posts).toEqual([expect.objectContaining({ city: "Toledo" })]);
    const person = await pg.query("select recipient_first_name, address_line1, city, zip from public.people where id = $1", [r.personId]);
    expect(person.rows[0]).toEqual({ recipient_first_name: "Ann", address_line1: "7 Lake Ave", city: "Toledo", zip: "43604" });

    // Not saved unless asked, and an address that fails the check is refused.
    const s = await newRound(u);
    await approveAndBuy({ shownMaxCents: SHOWN, userId: u.userId, roundId: s.roundId, ideaIds: s.ideaIds, shipTo: { kind: "other", address: { ...address, city: "Lima" }, saveToPerson: false } }, deps());
    expect((await pg.query("select city from public.people where id = $1", [s.personId])).rows[0].city).toBe("Dayton");
    const t = await newRound(u);
    expect(
      await approveAndBuy({ shownMaxCents: SHOWN, userId: u.userId, roundId: t.roundId, ideaIds: t.ideaIds, shipTo: { kind: "other", address: { ...address, state: "Ohio" }, saveToPerson: true } }, deps()),
    ).toEqual({ ok: false, error: "no_address" });
    expect(await orders(t.roundId)).toHaveLength(0);
  });

  // ─── an address typed at the buy ──────────────────────────────────────────

  const TYPED = { firstName: "Ann", lastName: "Lee", line1: "7 Lake Ave", line2: null, city: "Toledo", state: "OH", zip: "43604" };
  const forgetAddress = (personId: string) =>
    pg.query(
      `update public.people set recipient_first_name = null, recipient_last_name = null, address_line1 = null, city = null, state = null, zip = null
        where id = $1`,
      [personId],
    );
  const personAddress = async (personId: string) =>
    (await pg.query("select recipient_first_name, address_line1, city, zip from public.people where id = $1", [personId])).rows[0];
  const settingsAddress = async (userId: string) =>
    (await pg.query("select address_line1, city, share_for_gifts from public.account_addresses where user_id = $1", [userId])).rows;

  /** Runs `run` with console.log captured, and returns its events too. */
  async function withEvents<T>(run: () => Promise<T>): Promise<{ result: T; events: Record<string, unknown>[]; written: string }> {
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    try {
      const result = await run();
      const lines = log.mock.calls.map((c) => String(c[0]));
      return { result, events: lines.map((l) => JSON.parse(l)), written: lines.join("\n") };
    } finally {
      log.mockRestore();
    }
  }
  /** No street, city, ZIP or name from the typed address in any event (E6). */
  const expectNoAddressIn = (written: string) => {
    for (const text of ["Lake", "Toledo", "43604", "Ann", "Lee"]) expect(written).not.toContain(text);
  };

  it("a person with no address, shipped to them, is refused no_address and nothing is ordered (AC-7)", async () => {
    const u = await newUser();
    const r = await newRound(u);
    await forgetAddress(r.personId);
    expect(await approveAndBuy({ shownMaxCents: SHOWN, userId: u.userId, roundId: r.roundId, ideaIds: r.ideaIds }, deps())).toEqual({ ok: false, error: "no_address" });
    expect(await approveAndBuy({ shownMaxCents: SHOWN, userId: u.userId, roundId: r.roundId, ideaIds: r.ideaIds, shipTo: { kind: "recipient" } }, deps())).toEqual({
      ok: false,
      error: "no_address",
    });
    expect(await orders(r.roundId)).toHaveLength(0);
    expect(zinc.calls).toEqual([]);
  });

  it("an address typed for the person is ordered to them, recorded as theirs, and saved on them before placing (AC-6c)", async () => {
    const u = await newUser();
    const r = await newRound(u);
    await forgetAddress(r.personId);
    const { result, written } = await withEvents(() =>
      approveAndBuy({ shownMaxCents: SHOWN, userId: u.userId, roundId: r.roundId, ideaIds: r.ideaIds, shipTo: { kind: "recipient", address: TYPED } }, deps()),
    );
    expect(result).toEqual(ORDERED);
    const [o] = await orders(r.roundId);
    expect(await destination(o.id)).toEqual({ ship_to: "recipient", address_source: "own", ship_city: "Toledo", address_line1: "7 Lake Ave", city: "Toledo" });
    // Placing reads a recipient order's address from the person, so this post proves it was saved first.
    expect(zinc.posts).toEqual([expect.objectContaining({ city: "Toledo" })]);
    expect(await personAddress(r.personId)).toEqual({ recipient_first_name: "Ann", address_line1: "7 Lake Ave", city: "Toledo", zip: "43604" });
    expect(await settingsAddress(u.userId)).toEqual([]);
    expectNoAddressIn(written);
  });

  it("if saving the typed address on the person fails, the gift is held for an address and ships nowhere (AC-6c)", async () => {
    const u = await newUser();
    const r = await newRound(u);
    await forgetAddress(r.personId);
    const real = deps().db;
    const refused = { data: null, error: { code: "XX000", message: "down" } };
    const failedUpdate: Record<string, unknown> = {
      eq: () => failedUpdate,
      is: () => failedUpdate,
      then: (resolve: (v: typeof refused) => unknown) => Promise.resolve(refused).then(resolve),
    };
    const peopleWontSave = new Proxy(real, {
      get(target, prop, receiver) {
        if (prop !== "from") return Reflect.get(target, prop, receiver);
        return (table: string) => {
          const builder = (target.from as (t: string) => object).call(target, table);
          if (table !== "people") return builder;
          return new Proxy(builder, { get: (b, p, rb) => (p === "update" ? () => failedUpdate : Reflect.get(b, p, rb)) });
        };
      },
    });

    const { result, events, written } = await withEvents(() =>
      approveAndBuy({ shownMaxCents: SHOWN, userId: u.userId, roundId: r.roundId, ideaIds: r.ideaIds, shipTo: { kind: "recipient", address: TYPED } }, deps({ db: peopleWontSave })),
    );

    expect(result).toEqual({ ok: true, status: "held", reason: "address" });
    expect(zinc.calls).toEqual([]);
    expect(await round(r.roundId)).toMatchObject({ status: "needs_attention", attention_reason: "address" });
    expect((await destination((await orders(r.roundId))[0].id)).ship_to).toBe("recipient");
    expect(await personAddress(r.personId)).toMatchObject({ address_line1: null });
    // The buyer is told, as for any gift held for an address.
    expect(advanceRound).toHaveBeenCalledWith(r.roundId);
    expect(events.find((e) => e.event === "order.address_save_failed")).toMatchObject({ round_id: r.roundId, user_id: u.userId, to: "person" });
    expectNoAddressIn(written);
  });

  it("a typed person address Zinc rejects is held as the person's, and saving a new one places it (AC-10)", async () => {
    const u = await newUser();
    const r = await newRound(u);
    await forgetAddress(r.personId);
    expect(await approveAndBuy({ shownMaxCents: SHOWN, userId: u.userId, roundId: r.roundId, ideaIds: r.ideaIds, shipTo: { kind: "recipient", address: TYPED } }, deps())).toEqual(ORDERED);
    const [first] = await orders(r.roundId);
    await pg.query("select concierge.settle_order($1, $2, 'failed', 'invalid_shipping_address', null)", [u.userId, first.id]);
    expect(await round(r.roundId)).toMatchObject({ status: "needs_attention", attention_reason: "address" });
    const [, held] = await orders(r.roundId);
    expect(held).toMatchObject({ status: "held", hold_reason: "address" });
    expect((await destination(held.id)).ship_to).toBe("recipient");

    await pg.query("update public.people set address_line1 = '9 Elm St', city = 'Columbus' where id = $1", [r.personId]);
    zinc.posts = [];
    await placeAddressHeld(u.userId, r.personId, deps());
    expect(zinc.posts).toEqual([expect.objectContaining({ ref: held.id, city: "Columbus" })]);
  });

  it("a refusal from approve_round saves no typed address, to the person or to Settings (AC-6c, AC-6d)", async () => {
    const u = await newUser();
    const owner = await newUser();
    const list = await pg.query("insert into lists.lists (owner_id, title) values ($1, 'List') returning id", [owner.userId]);
    const taken = await pg.query("insert into lists.list_items (list_id, position, name, price_cents) values ($1, 0, 'Lamp', 4000) returning id", [list.rows[0].id]);
    await pg.query("insert into lists.gift_claims (item_id, claimer_id, claimer_name) values ($1, $2, 'Bea')", [taken.rows[0].id, owner.userId]);
    const s = await newRound(u, { listItems: [taken.rows[0].id] });
    await forgetAddress(s.personId);

    for (const shipTo of [{ kind: "recipient" as const, address: TYPED }, { kind: "buyer" as const, address: TYPED }]) {
      expect(await approveAndBuy({ shownMaxCents: SHOWN, userId: u.userId, roundId: s.roundId, ideaIds: s.ideaIds, shipTo }, deps())).toEqual({ ok: false, error: "claimed" });
    }
    expect(await orders(s.roundId)).toHaveLength(0);
    expect(await personAddress(s.personId)).toMatchObject({ address_line1: null, city: null });
    expect(await settingsAddress(u.userId)).toEqual([]);
    expect(zinc.calls).toEqual([]);
  });

  it("a typed person address is refused while a list owner shares one, and Another address isn't saved on them then (T61)", async () => {
    const u = await newUser();
    const r = await newRound(u);
    await shareWith(r, u);
    expect(await approveAndBuy({ shownMaxCents: SHOWN, userId: u.userId, roundId: r.roundId, ideaIds: r.ideaIds, shipTo: { kind: "recipient", address: TYPED } }, deps())).toEqual({
      ok: false,
      error: "no_address",
    });
    expect(await orders(r.roundId)).toHaveLength(0);
    expect(zinc.calls).toEqual([]);

    const s = await newRound(u);
    await shareWith(s, u);
    expect(
      await approveAndBuy({ shownMaxCents: SHOWN, userId: u.userId, roundId: s.roundId, ideaIds: s.ideaIds, shipTo: { kind: "other", address: TYPED, saveToPerson: true } }, deps()),
    ).toEqual(ORDERED);
    expect(zinc.posts).toEqual([expect.objectContaining({ city: "Toledo" })]);
    expect(await personAddress(s.personId)).toEqual({ recipient_first_name: "Mary", address_line1: "12 Oak St", city: "Dayton", zip: "45402" });
  });

  it("a typed person address is refused as busy when the person has a shippable address of their own by now, which is kept", async () => {
    const u = await newUser();
    const r = await newRound(u);
    // Another tab saved Mary's address after this page loaded with none.
    expect(await approveAndBuy({ shownMaxCents: SHOWN, userId: u.userId, roundId: r.roundId, ideaIds: r.ideaIds, shipTo: { kind: "recipient", address: TYPED } }, deps())).toEqual({
      ok: false,
      error: "busy",
    });
    expect(await orders(r.roundId)).toHaveLength(0);
    expect(zinc.calls).toEqual([]);
    expect(await personAddress(r.personId)).toEqual({ recipient_first_name: "Mary", address_line1: "12 Oak St", city: "Dayton", zip: "45402" });
  });

  it("a typed person address replaces a saved one that can't be shipped to", async () => {
    const u = await newUser();
    const r = await newRound(u);
    await pg.query("update public.people set state = 'Ohio' where id = $1", [r.personId]);
    expect(await approveAndBuy({ shownMaxCents: SHOWN, userId: u.userId, roundId: r.roundId, ideaIds: r.ideaIds, shipTo: { kind: "recipient", address: TYPED } }, deps())).toEqual(ORDERED);
    expect(zinc.posts).toEqual([expect.objectContaining({ city: "Toledo" })]);
    expect(await personAddress(r.personId)).toEqual({ recipient_first_name: "Ann", address_line1: "7 Lake Ave", city: "Toledo", zip: "43604" });
  });

  /** Our real database, with the shared-address read failing, like a dropped connection would. */
  function sharedReadFails() {
    const real = deps().db;
    return new Proxy(real, {
      get(target, prop, receiver) {
        if (prop !== "rpc") return Reflect.get(target, prop, receiver);
        return (fn: string, args: Record<string, unknown>) =>
          fn === "shared_address_for_person"
            ? Promise.resolve({ data: null, error: { code: "XX000", message: "down" } })
            : (target.rpc as (f: string, a: unknown) => unknown).call(target, fn, args);
      },
    });
  }

  it("Another address still goes when the shared address can't be read; it just isn't saved on the person", async () => {
    const u = await newUser();
    const r = await newRound(u);
    const { result, events, written } = await withEvents(() =>
      approveAndBuy(
        { shownMaxCents: SHOWN, userId: u.userId, roundId: r.roundId, ideaIds: r.ideaIds, shipTo: { kind: "other", address: TYPED, saveToPerson: true } },
        deps({ db: sharedReadFails() }),
      ),
    );
    expect(result).toEqual(ORDERED);
    expect(zinc.posts).toEqual([expect.objectContaining({ city: "Toledo" })]);
    expect(await personAddress(r.personId)).toEqual({ recipient_first_name: "Mary", address_line1: "12 Oak St", city: "Dayton", zip: "45402" });
    expect(events.find((e) => e.event === "order.person_address_not_saved")).toMatchObject({ user_id: u.userId, person_id: r.personId });
    expectNoAddressIn(written);
  });

  it("an address typed for the person is refused when the shared address can't be read: it decides where the gift ships", async () => {
    const u = await newUser();
    const r = await newRound(u);
    await forgetAddress(r.personId);
    const outcome = await approveAndBuy(
      { shownMaxCents: SHOWN, userId: u.userId, roundId: r.roundId, ideaIds: r.ideaIds, shipTo: { kind: "recipient", address: TYPED } },
      deps({ db: sharedReadFails() }),
    ).catch((e: unknown) => e);
    expect(outcome).not.toEqual(ORDERED);
    expect(await orders(r.roundId)).toHaveLength(0);
    expect(zinc.calls).toEqual([]);
    expect(await personAddress(r.personId)).toMatchObject({ address_line1: null });
  });

  it("My address typed with none in Settings: ordered to the buyer and saved to Settings (AC-6d)", async () => {
    const u = await newUser();
    const r = await newRound(u);
    const { result, written } = await withEvents(() =>
      approveAndBuy({ shownMaxCents: SHOWN, userId: u.userId, roundId: r.roundId, ideaIds: r.ideaIds, shipTo: { kind: "buyer", address: TYPED } }, deps()),
    );
    expect(result).toEqual(ORDERED);
    const [o] = await orders(r.roundId);
    expect(await destination(o.id)).toEqual({ ship_to: "buyer", address_source: "own", ship_city: "Toledo", address_line1: "7 Lake Ave", city: "Toledo" });
    expect(zinc.posts).toEqual([expect.objectContaining({ city: "Toledo" })]);
    expect(await settingsAddress(u.userId)).toEqual([{ address_line1: "7 Lake Ave", city: "Toledo", share_for_gifts: false }]);
    // The person's own entry is untouched.
    expect(await personAddress(r.personId)).toMatchObject({ address_line1: "12 Oak St" });
    expectNoAddressIn(written);
  });

  it("My address typed while Settings already has one: ordered there, Settings untouched, one ids-only event", async () => {
    const u = await newUser();
    const r = await newRound(u);
    await pg.query(
      `insert into public.account_addresses (user_id, recipient_first_name, recipient_last_name, address_line1, city, state, zip)
       values ($1, 'Bo', 'Buyer', '5 Home Rd', 'Columbus', 'OH', '43215')`,
      [u.userId],
    );
    const { result, events, written } = await withEvents(() =>
      approveAndBuy({ shownMaxCents: SHOWN, userId: u.userId, roundId: r.roundId, ideaIds: r.ideaIds, shipTo: { kind: "buyer", address: TYPED } }, deps()),
    );
    expect(result).toEqual(ORDERED);
    expect(zinc.posts).toEqual([expect.objectContaining({ city: "Toledo" })]);
    expect(await settingsAddress(u.userId)).toEqual([{ address_line1: "5 Home Rd", city: "Columbus", share_for_gifts: false }]);
    const kept = events.filter((e) => e.event === "order.buyer_address_kept");
    expect(kept).toHaveLength(1);
    expect(Object.keys(kept[0]).sort()).toEqual(["at", "event", "round_id", "user_id"]);
    expect(kept[0]).toMatchObject({ round_id: r.roundId, user_id: u.userId });
    expectNoAddressIn(written);
  });

  it("a stale link after None of these returns replaced and places nothing", async () => {
    const u = await newUser();
    const r = await newRound(u);
    await pg.query("update concierge.gift_ideas set status = 'rejected' where round_id = $1", [r.roundId]);
    await pg.query("update concierge.gift_rounds set status = 'generating' where id = $1", [r.roundId]);
    expect(await approveAndBuy({ shownMaxCents: SHOWN, userId: u.userId, roundId: r.roundId, ideaIds: r.ideaIds }, deps())).toEqual({ ok: false, error: "replaced" });
    // The same once the new ideas are in and the round is open again.
    await pg.query("update concierge.gift_rounds set status = 'awaiting_approval' where id = $1", [r.roundId]);
    expect(await approveAndBuy({ shownMaxCents: SHOWN, userId: u.userId, roundId: r.roundId, ideaIds: r.ideaIds }, deps())).toEqual({ ok: false, error: "replaced" });
    expect(await orders(r.roundId)).toHaveLength(0);
    expect(zinc.calls).toEqual([]);
  });

  it("a gift note over zinc_gift_message_max_chars is refused", async () => {
    const u = await newUser();
    const r = await newRound(u);
    const max = Number((await pg.query("select value from concierge.app_settings where key = 'zinc_gift_message_max_chars'")).rows[0].value);
    expect(await approveAndBuy({ shownMaxCents: SHOWN, userId: u.userId, roundId: r.roundId, ideaIds: r.ideaIds, giftMessage: "x".repeat(max + 1) }, deps())).toEqual({
      ok: false,
      error: "gift_message_too_long",
    });
    expect(await orders(r.roundId)).toHaveLength(0);
    expect(await approveAndBuy({ shownMaxCents: SHOWN, userId: u.userId, roundId: r.roundId, ideaIds: r.ideaIds, giftMessage: "x".repeat(max) }, deps())).toEqual(ORDERED);
  });

  async function listItem(price = 4000): Promise<string> {
    const owner = await newUser();
    const list = await pg.query("insert into lists.lists (owner_id, title) values ($1, 'List') returning id", [owner.userId]);
    const item = await pg.query("insert into lists.list_items (list_id, position, name, price_cents) values ($1, 0, 'Vase', $2) returning id", [
      list.rows[0].id,
      price,
    ]);
    return item.rows[0].id;
  }

  it("a list gift whose link was cut returns not_shared and places nothing", async () => {
    const u = await newUser();
    const r = await newRound(u, { listItems: [await listItem()] });
    await pg.query("delete from lists.person_links where person_id = $1", [r.personId]);
    expect(await approveAndBuy({ shownMaxCents: SHOWN, userId: u.userId, roundId: r.roundId, ideaIds: r.ideaIds }, deps())).toEqual({ ok: false, error: "not_shared" });
    expect(await orders(r.roundId)).toHaveLength(0);
    expect((await round(r.roundId)).locked_until).toBeNull();
    expect(zinc.calls).toEqual([]);
  });

  it("a list gift already on another of the buyer's orders returns already_bought", async () => {
    const u = await newUser();
    const item = await listItem();
    const first = await newRound(u, { listItems: [item] });
    expect(await approveAndBuy({ shownMaxCents: SHOWN, userId: u.userId, roundId: first.roundId, ideaIds: first.ideaIds }, deps())).toEqual(ORDERED);
    const second = await newRound(u, { listItems: [item] });
    expect(await approveAndBuy({ shownMaxCents: SHOWN, userId: u.userId, roundId: second.roundId, ideaIds: second.ideaIds }, deps())).toEqual({
      ok: false,
      error: "already_bought",
    });
    expect(await orders(second.roundId)).toHaveLength(0);
  });

  // Regression guard (ALL-30 built it).
  it("a list gift approved is claimed for the buyer, and released when its order fails", async () => {
    const u = await newUser();
    const item = await listItem();
    const r = await newRound(u, { listItems: [item] });
    zinc.plan.set(urlOf(r.ideaIds[0]), [{ status: 400, code: "invalid_product" }]);
    const claims = async () => (await pg.query("select claimer_id, for_order from lists.gift_claims where item_id = $1", [item])).rows;
    let open!: () => void;
    zinc.gate = new Promise<void>((res) => (open = res));
    const posted = new Promise<void>((res) => (zinc.onPost = res));
    const buying = approveAndBuy({ shownMaxCents: SHOWN, userId: u.userId, roundId: r.roundId, ideaIds: r.ideaIds }, deps());
    await posted;
    expect(await claims()).toEqual([{ claimer_id: u.userId, for_order: true }]);
    open();
    expect(await buying).toMatchObject({ ok: true, status: "failed" });
    // A failure not yet dealt with may still be replaced, so the claim stays until it is:
    // here, the round closing at its deadline.
    expect(await claims()).toEqual([{ claimer_id: u.userId, for_order: true }]);
    await pg.query("update concierge.gift_rounds set closed_at = now() where id = $1", [r.roundId]);
    await pg.query("select concierge.reconcile_round($1, 'deadline')", [r.roundId]);
    expect(await claims()).toEqual([]);
  });
});
