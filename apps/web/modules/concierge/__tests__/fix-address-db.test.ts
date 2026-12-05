// Fixing an address the store rejected for a gift going to the buyer or another address
// (ALL-173). Our own database is real (local Supabase, E5); only Zinc is faked. Skipped when
// the local database isn't running. The kill switch is a shared setting: tests that flip it put it back.
import { randomUUID } from "node:crypto";
import { createClient } from "@supabase/supabase-js";
import { Client } from "pg";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { Database } from "@gifts-af/core";
import { LOCAL_DB, localStack, ownStaleOrders } from "../../../test/local-db";
import { approveAndBuy } from "../purchase/approve";
import { fixHeldAddress, readAddressFix } from "../purchase/fix-address";
import { placeHeldForUser, placeRound } from "../purchase/place";
import type { PurchaseDeps } from "../purchase/store";
import { createSupabaseNotifyStore } from "../notify/store";
import { connectKey } from "../zinc/orders";
import { FakeZinc } from "./fake-zinc";

vi.mock("server-only", () => ({}));

const stack = await localStack({ api: true });
const APP_KEY = `zn_test_app_${randomUUID()}`;

describe.skipIf(!stack)("fixing a rejected address to the buyer or elsewhere (real local database, fake Zinc)", () => {
  let pg: Client;
  const users: string[] = [];
  let zinc: FakeZinc;
  let killSwitchBefore: string;
  const advanceRound = vi.fn<(roundId: string) => Promise<unknown>>(async () => "advanced");

  beforeAll(async () => {
    pg = new Client({ connectionString: LOCAL_DB });
    await pg.connect();
    killSwitchBefore = (await pg.query("select value from concierge.app_settings where key = 'zinc_ordering_enabled'")).rows[0].value;
    await setSwitch(true);
  });
  afterAll(async () => {
    await pg.query("update concierge.app_settings set value = $1 where key = 'zinc_ordering_enabled'", [killSwitchBefore]);
    if (users.length) await pg.query("delete from auth.users where id = any($1::uuid[])", [users]);
    await pg.end();
  });
  beforeEach(async () => {
    await setSwitch(true);
    zinc = new FakeZinc((key) => key === APP_KEY || users.some((u) => key === `zn_test_${u}`));
    advanceRound.mockClear();
  });

  const setSwitch = (on: boolean) => pg.query("update concierge.app_settings set value = $1 where key = 'zinc_ordering_enabled'", [on ? "1" : "0"]);

  const deps = (over: Partial<PurchaseDeps> = {}): PurchaseDeps => ({
    db: ownStaleOrders(createClient<Database>(stack!.supabase!.url, stack!.supabase!.serviceRoleKey, { auth: { persistSession: false } }), users),
    http: { base: "https://zinc.test", timeoutMs: 1000, fetch: zinc.fetch },
    env: "test",
    webhookBaseUrl: "https://giftsaf.test",
    now: new Date(),
    settings: { feeCents: 100, marginPct: 10 },
    advanceRound,
    sleep: async () => {},
    clock: () => 0,
    connectKey: connectKey(APP_KEY),
    ...over,
  });

  // ─── fixtures ─────────────────────────────────────────────────────────────

  async function newUser(): Promise<string> {
    const userId = randomUUID();
    users.push(userId);
    await pg.query(
      `insert into auth.users (id, instance_id, aud, role, email, raw_user_meta_data, created_at, updated_at)
       values ($1, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', $2, '{}', now(), now())`,
      [userId, `fix-address-${userId}@example.com`],
    );
    await pg.query("insert into concierge.accounts (user_id, funding_mode, paid_features, buyer_phone) values ($1, 'zinc_wallet', true, '5555550100')", [userId]);
    await pg.query("select concierge.zinc_store_secrets($1, $2, $3, $4, 'test')", [userId, `zn_test_${userId}`, `zn_whsec_${randomUUID()}`, randomUUID()]);
    return userId;
  }

  type Round = { roundId: string; personId: string; ideaIds: string[] };
  async function newRound(userId: string, o: { totals?: number[] } = {}): Promise<Round> {
    const person = await pg.query(
      `insert into public.people (user_id, name, relationship, recipient_first_name, recipient_last_name, address_line1, city, state, zip, country)
       values ($1, 'Mary', 'friend', 'Mary', 'Allen', '12 Oak St', 'Dayton', 'OH', '45402', 'US') returning id`,
      [userId],
    );
    const occasion = await pg.query("insert into concierge.occasions (user_id, person_id, kind) values ($1, $2, 'christmas') returning id", [userId, person.rows[0].id]);
    const round = await pg.query(
      `insert into concierge.gift_rounds (user_id, person_id, occasion_id, occasion_year, occasion_date, ship_by_deadline, budget_cents, status, next_action_at, heads_up_on)
       values ($1, $2, $3, 2030, current_date + 37, current_date + 30, 10000, 'awaiting_approval', now() + interval '1 day', current_date) returning id`,
      [userId, person.rows[0].id, occasion.rows[0].id],
    );
    const roundId = round.rows[0].id as string;
    const ideaIds: string[] = [];
    for (const [i, total] of (o.totals ?? [4200]).entries()) {
      const idea = await pg.query(
        `insert into concierge.gift_ideas (user_id, round_id, title, product_url, price_cents, est_total_cents, handling_days_max, delivery_days_min, delivery_days_max, rank)
         values ($1, $2, 'Gift', 'https://shop.test/pending', $3, $3, 2, 3, 5, $4) returning id`,
        [userId, roundId, total, i + 1],
      );
      const id = idea.rows[0].id as string;
      await pg.query("update concierge.gift_ideas set product_url = $2 where id = $1", [id, urlOf(id)]);
      ideaIds.push(id);
    }
    return { roundId, personId: person.rows[0].id, ideaIds };
  }
  const urlOf = (ideaId: string) => `https://shop.test/p/${ideaId}`;

  const BAD = { recipient_first_name: "Alex", recipient_last_name: "Morgan", address_line1: "88 Pine Avenue", address_line2: "Apt 3B", city: "Denver", state: "CO", zip: "80230", country: "US" };
  const FIXED = { firstName: "Alex", lastName: "Morgan", line1: "88 Pine Avenue", line2: "Apt 3C", city: "Denver", state: "CO", zip: "80203" };

  /**
   * Approved to the buyer (or another address) at `BAD`, then placed: Zinc rejects the address at
   * once, so the round is held for an address with a replacement that has no snapshot.
   */
  async function rejected(userId: string, shipTo: "buyer" | "other" = "buyer", o: { totals?: number[] } = {}): Promise<Round> {
    const r = await newRound(userId, o);
    const lock = (await pg.query("select locked_until::text from concierge.claim_round_now($1, now())", [r.roundId])).rows[0].locked_until;
    const orders = r.ideaIds.map((id) => ({ idea_id: id, max_price_cents: 4520, fee_cents: 100, ship_to: shipTo, address_source: "own", address: BAD }));
    await pg.query("select concierge.approve_round($1, $2, $3, $4)", [r.roundId, userId, lock, JSON.stringify(orders)]);
    await pg.query("select concierge.release_round($1, $2)", [r.roundId, lock]);
    for (const id of r.ideaIds) zinc.plan.set(urlOf(id), [{ status: 400, code: "invalid_shipping_address" }, "ok"]);
    await placeHeldForUser(userId, deps());
    expect(await round(r.roundId)).toMatchObject({ status: "needs_attention", attention_reason: "address" });
    zinc.posts = [];
    return r;
  }

  const orders = async (roundId: string) =>
    (
      await pg.query(
        `select o.id, o.idea_id, o.status, o.hold_reason, o.failure_type, o.max_price_cents, o.ship_to, o.ship_city, o.address_source,
                o.idempotency_key::text as idem
           from concierge.orders o join concierge.gift_ideas i on i.id = o.idea_id
          where o.round_id = $1 order by i.rank, o.created_at, o.id`,
        [roundId],
      )
    ).rows;
  const round = async (roundId: string) =>
    (await pg.query("select status::text as status, attention_reason from concierge.gift_rounds where id = $1", [roundId])).rows[0];
  const snapshot = async (orderId: string) =>
    (await pg.query("select address_line1, address_line2, city, zip from concierge.order_addresses where order_id = $1", [orderId])).rows[0] ?? null;
  const heldOf = async (roundId: string) => (await orders(roundId)).filter((o) => o.status === "held");

  // ─── placing with a fixed address ─────────────────────────────────────────

  it("placeRound sends a fixed address for a held buyer order with no snapshot, on its own key", async () => {
    const u = await newUser();
    const r = await rejected(u);
    const [held] = await heldOf(r.roundId);
    const lock = (await pg.query("select locked_until::text from concierge.claim_round_now($1, now())", [r.roundId])).rows[0].locked_until;
    const fixed = { ...BAD, address_line2: "Apt 3C", zip: "80203", phone: null };

    await placeRound(r.roundId, lock, deps(), { address: true, fixedAddress: { orderIds: [held.id], address: fixed } });

    expect(zinc.posts).toEqual([expect.objectContaining({ ref: held.id, idem: held.idem, city: "Denver" })]);
    expect(zinc.posts[0].body.shipping_address).toMatchObject({ address_line2: "Apt 3C", postal_code: "80203" });
    expect(await snapshot(held.id)).toEqual({ address_line1: "88 Pine Avenue", address_line2: "Apt 3C", city: "Denver", zip: "80203" });
    expect((await orders(r.roundId)).find((o) => o.id === held.id)).toMatchObject({ status: "placing", ship_city: "Denver", address_source: "own", ship_to: "buyer" });
  });

  it("without a fixed address it's held for an address again, as before", async () => {
    const u = await newUser();
    const r = await rejected(u);
    const lock = (await pg.query("select locked_until::text from concierge.claim_round_now($1, now())", [r.roundId])).rows[0].locked_until;
    await placeRound(r.roundId, lock, deps(), { address: true });
    expect(zinc.posts).toEqual([]);
    expect(await round(r.roundId)).toMatchObject({ status: "needs_attention", attention_reason: "address" });
  });

  // ─── fixHeldAddress ───────────────────────────────────────────────────────

  it("AC-3: the corrected address is ordered once, the buyer is told, and it's placing", async () => {
    const u = await newUser();
    const r = await rejected(u);
    const [held] = await heldOf(r.roundId);

    const result = await fixHeldAddress({ userId: u, roundId: r.roundId, address: FIXED }, deps());

    expect(result).toMatchObject({ ok: true });
    expect(zinc.posts).toEqual([expect.objectContaining({ ref: held.id, idem: held.idem })]);
    expect(await snapshot(held.id)).toMatchObject({ address_line2: "Apt 3C", zip: "80203" });
    expect((await orders(r.roundId)).find((o) => o.id === held.id)?.status).toBe("placing");
    expect(await round(r.roundId)).toMatchObject({ status: "ordered" });
  });

  it("AC-4: another address is fixed the same way, and nothing is saved on the person or in Settings", async () => {
    const u = await newUser();
    const r = await rejected(u, "other");
    const personBefore = (await pg.query("select address_line1, city, zip from public.people where id = $1", [r.personId])).rows[0];

    expect(await fixHeldAddress({ userId: u, roundId: r.roundId, address: FIXED }, deps())).toMatchObject({ ok: true });

    expect(zinc.posts).toHaveLength(1);
    expect((await pg.query("select address_line1, city, zip from public.people where id = $1", [r.personId])).rows[0]).toEqual(personBefore);
    expect((await pg.query("select count(*)::int as n from public.account_addresses where user_id = $1", [u])).rows[0].n).toBe(0);
  });

  it("AC-5: the address the store rejected is refused before any Zinc call, ignoring case and spacing", async () => {
    const u = await newUser();
    const r = await rejected(u);
    const same = { firstName: "alex", lastName: "MORGAN", line1: "88  Pine Avenue", line2: "apt 3b", city: "Denver", state: "CO", zip: "80230" };
    expect(await fixHeldAddress({ userId: u, roundId: r.roundId, address: same }, deps())).toEqual({ ok: false, error: "same_address" });
    expect(zinc.posts).toEqual([]);
    expect(await heldOf(r.roundId)).toHaveLength(1);
  });

  it("AC-6: an address that fails the format check is refused with its fields, and nothing is written", async () => {
    const u = await newUser();
    const r = await rejected(u);
    const result = await fixHeldAddress({ userId: u, roundId: r.roundId, address: { ...FIXED, zip: "8020" } }, deps());
    expect(result).toMatchObject({ ok: false, error: "bad_address", fields: { zip: expect.any(String) } });
    expect(zinc.posts).toEqual([]);
  });

  it("AC-7: rejected again, it's held again with the new address to fix", async () => {
    const u = await newUser();
    const r = await rejected(u);
    zinc.plan.set(urlOf(r.ideaIds[0]), [{ status: 400, code: "invalid_shipping_address" }]);

    expect(await fixHeldAddress({ userId: u, roundId: r.roundId, address: FIXED }, deps())).toMatchObject({ ok: true, status: "held", rejectedAgain: true });

    expect(zinc.posts).toHaveLength(1);
    expect(await round(r.roundId)).toMatchObject({ status: "needs_attention", attention_reason: "address" });
    // Told again, as after any rejection (no silent state).
    expect(advanceRound).toHaveBeenCalledWith(r.roundId);
    expect(await heldOf(r.roundId)).toHaveLength(1);
    expect(await readAddressFix(deps(), { userId: u, roundId: r.roundId })).toMatchObject({ rejected: { address_line2: "Apt 3C", zip: "80203" } });
  });

  it("AC-8: never above the cap the buyer approved", async () => {
    const u = await newUser();
    const r = await rejected(u);
    await fixHeldAddress({ userId: u, roundId: r.roundId, address: FIXED }, deps());
    expect(zinc.posts[0].maxPrice).toBeLessThanOrEqual(4520);
    expect((await orders(r.roundId)).every((o) => o.max_price_cents <= 4520)).toBe(true);
  });

  it("AC-9: two fixes at once make one order", async () => {
    const u = await newUser();
    const r = await rejected(u);
    let open!: () => void;
    zinc.gate = new Promise<void>((res) => (open = res));
    const posted = new Promise<void>((res) => (zinc.onPost = res));
    const first = fixHeldAddress({ userId: u, roundId: r.roundId, address: FIXED }, deps());
    await posted;
    const second = await fixHeldAddress({ userId: u, roundId: r.roundId, address: FIXED }, deps());
    open();
    expect(await first).toMatchObject({ ok: true });
    expect(second).toEqual({ ok: false, error: "busy" });
    // Ordered now, so the round can't be leased: sorted out meanwhile.
    expect(await fixHeldAddress({ userId: u, roundId: r.roundId, address: FIXED }, deps())).toEqual({ ok: false, error: "not_open" });
    expect(zinc.posts).toHaveLength(1);
  });

  it("AC-10: on the ship-by day nothing is ordered", async () => {
    const u = await newUser();
    const r = await rejected(u);
    await pg.query("update concierge.gift_rounds set ship_by_deadline = current_date where id = $1", [r.roundId]);
    expect(await fixHeldAddress({ userId: u, roundId: r.roundId, address: FIXED }, deps())).toEqual({ ok: false, error: "not_open" });
    expect(await readAddressFix(deps(), { userId: u, roundId: r.roundId })).toBeNull();
    expect(zinc.posts).toEqual([]);
  });

  it("AC-11: a gift that can't arrive in time fails too_late, with nothing ordered", async () => {
    const u = await newUser();
    const r = await rejected(u);
    await pg.query("update concierge.gift_rounds set occasion_date = current_date + 2, ship_by_deadline = current_date + 1 where id = $1", [r.roundId]);
    await fixHeldAddress({ userId: u, roundId: r.roundId, address: FIXED }, deps());
    expect(zinc.posts).toEqual([]);
    expect((await orders(r.roundId)).map((o) => o.failure_type)).toContain("too_late");
  });

  it("AC-12: with ordering switched off or no phone, nothing is sent and the gift stays held for its address", async () => {
    const u = await newUser();
    const r = await rejected(u);
    await setSwitch(false);
    expect(await fixHeldAddress({ userId: u, roundId: r.roundId, address: FIXED }, deps())).toEqual({ ok: false, error: "on_hold" });
    await setSwitch(true);
    await pg.query("update concierge.accounts set buyer_phone = null where user_id = $1", [u]);
    expect(await fixHeldAddress({ userId: u, roundId: r.roundId, address: FIXED }, deps())).toEqual({ ok: false, error: "on_hold" });
    expect(zinc.posts).toEqual([]);
    expect(await heldOf(r.roundId)).toMatchObject([{ hold_reason: "address" }]);
    expect(await round(r.roundId)).toMatchObject({ status: "needs_attention", attention_reason: "address" });
  });

  it("gifts going to different places can't share one fix, and placing never uses it for an order it wasn't given", async () => {
    const u = await newUser();
    const r = await rejected(u, "buyer", { totals: [2000, 2000] });
    const [a, b] = await heldOf(r.roundId);
    // The second gift was rejected at another address: another place, so one form can't fix both.
    const lastB = (await pg.query("select id from concierge.orders where idea_id = $1 and status = 'failed' order by created_at desc limit 1", [b.idea_id])).rows[0].id;
    await pg.query("update concierge.order_addresses set address_line1 = '1 Other Rd' where order_id = $1", [lastB]);
    expect(await readAddressFix(deps(), { userId: u, roundId: r.roundId })).toBe("mixed");
    expect(await fixHeldAddress({ userId: u, roundId: r.roundId, address: FIXED }, deps())).toEqual({ ok: false, error: "mixed" });

    const lock = (await pg.query("select locked_until::text from concierge.claim_round_now($1, now())", [r.roundId])).rows[0].locked_until;
    await placeRound(r.roundId, lock, deps(), { address: true, fixedAddress: { orderIds: [a.id], address: { ...BAD, zip: "80203", phone: null } } });
    expect(zinc.posts).toEqual([]);
    expect(await snapshot(a.id)).toBeNull();
    expect(await snapshot(b.id)).toBeNull();
  });

  it("AC-13: another buyer's round, or one held for the person's own address, is not found", async () => {
    const u = await newUser();
    const other = await newUser();
    const r = await rejected(u);
    expect(await fixHeldAddress({ userId: other, roundId: r.roundId, address: FIXED }, deps())).toEqual({ ok: false, error: "not_found" });
    expect(await readAddressFix(deps(), { userId: other, roundId: r.roundId })).toBeNull();

    const toPerson = await newRound(u);
    const lock = (await pg.query("select locked_until::text from concierge.claim_round_now($1, now())", [toPerson.roundId])).rows[0].locked_until;
    await pg.query("select concierge.approve_round($1, $2, $3, $4)", [
      toPerson.roundId,
      u,
      lock,
      JSON.stringify([{ idea_id: toPerson.ideaIds[0], max_price_cents: 4520, fee_cents: 100, ship_to: "recipient", address_source: "own", address: { ...BAD } }]),
    ]);
    await pg.query("select concierge.release_round($1, $2)", [toPerson.roundId, lock]);
    zinc.plan.set(urlOf(toPerson.ideaIds[0]), [{ status: 400, code: "invalid_shipping_address" }]);
    await placeHeldForUser(u, deps());
    zinc.posts = [];
    expect(await fixHeldAddress({ userId: u, roundId: toPerson.roundId, address: FIXED }, deps())).toEqual({ ok: false, error: "not_current" });
    expect(await readAddressFix(deps(), { userId: u, roundId: toPerson.roundId })).toBeNull();
    expect(zinc.posts).toEqual([]);
  });

  it("AC-14: the email's cancel link still cancels it", async () => {
    const u = await newUser();
    const r = await rejected(u);
    await pg.query("select concierge.cancel_held($1, 'cancel')", [r.roundId]);
    expect(await heldOf(r.roundId)).toEqual([]);
    expect(await fixHeldAddress({ userId: u, roundId: r.roundId, address: FIXED }, deps())).toMatchObject({ ok: false });
    expect(zinc.posts).toEqual([]);
  });

  it("readAddressFix: the rejected address to start from, what it can cost, and whether Settings holds it", async () => {
    const u = await newUser();
    const r = await rejected(u, "buyer", { totals: [2000, 2000] });
    const fix = await readAddressFix(deps(), { userId: u, roundId: r.roundId });
    expect(fix).toMatchObject({
      shipTo: "buyer",
      rejected: { address_line1: "88 Pine Avenue", address_line2: "Apt 3B", zip: "80230" },
      byCard: false,
      settingsSame: false,
    });
    if (!fix || fix === "mixed") throw new Error("expected a fix");
    expect(fix.orderIds).toHaveLength(2);
    const held = await heldOf(r.roundId);
    expect(fix.capCents).toBe(held.reduce((sum, o) => sum + o.max_price_cents + 100, 0));

    await pg.query(
      `insert into public.account_addresses (user_id, recipient_first_name, recipient_last_name, address_line1, address_line2, city, state, zip)
       values ($1, 'Alex', 'Morgan', '88 Pine Avenue', 'Apt 3B', 'Denver', 'CO', '80230')`,
      [u],
    );
    expect(await readAddressFix(deps(), { userId: u, roundId: r.roundId })).toMatchObject({ settingsSame: true });

    // One form fixes both gifts.
    expect(await fixHeldAddress({ userId: u, roundId: r.roundId, address: FIXED }, deps())).toMatchObject({ ok: true });
    expect(zinc.posts).toHaveLength(2);
    // Settings is never changed (owner, 2026-12-05).
    expect((await pg.query("select zip from public.account_addresses where user_id = $1", [u])).rows[0].zip).toBe("80230");
  });

  it("AC-8, AC-12: a card gift is fixed within its approved charge cap, and waits while card payments are off", async () => {
    const connectBefore = (await pg.query("select value from concierge.app_settings where key = 'connect_enabled'")).rows[0].value;
    try {
      await pg.query("update concierge.app_settings set value = '1' where key = 'connect_enabled'");
      const u = randomUUID();
      users.push(u);
      await pg.query(
        `insert into auth.users (id, instance_id, aud, role, email, raw_user_meta_data, created_at, updated_at)
         values ($1, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', $2, '{}', now(), now())`,
        [u, `fix-address-card-${u}@example.com`],
      );
      await pg.query(
        `insert into concierge.accounts (user_id, paid_features, buyer_phone, funding_mode, stripe_customer_id, stripe_payment_method_id)
         values ($1, true, '5555550100', 'connect', $2, $3)`,
        [u, `cus_${u}`, `pm_${u}`],
      );
      const r = await newRound(u);
      // A card buy charges the goods total plus the fee.
      await pg.query("update concierge.gift_ideas set goods_cents = 4100 where round_id = $1", [r.roundId]);
      zinc.plan.set(urlOf(r.ideaIds[0]), [{ status: 400, code: "invalid_shipping_address" }, "ok"]);
      const draft = { firstName: "Alex", lastName: "Morgan", line1: "88 Pine Avenue", line2: "Apt 3B", city: "Denver", state: "CO", zip: "80230" };
      expect(
        await approveAndBuy({ userId: u, roundId: r.roundId, ideaIds: r.ideaIds, shownMaxCents: 1_000_000, shipTo: { kind: "other", address: draft, saveToPerson: false } }, deps()),
      ).toMatchObject({ ok: true });
      expect(await round(r.roundId)).toMatchObject({ status: "needs_attention", attention_reason: "address" });
      const [held] = (await pg.query("select id, max_price_cents, max_charge_cents from concierge.orders where round_id = $1 and status = 'held'", [r.roundId])).rows;
      expect(held.max_charge_cents).not.toBeNull();
      const fix = await readAddressFix(deps(), { userId: u, roundId: r.roundId });
      expect(fix).toMatchObject({ shipTo: "other", byCard: true, capCents: held.max_charge_cents, settingsSame: false });
      zinc.posts = [];

      await pg.query("update concierge.app_settings set value = '0' where key = 'connect_enabled'");
      expect(await fixHeldAddress({ userId: u, roundId: r.roundId, address: FIXED }, deps())).toEqual({ ok: false, error: "on_hold" });
      expect(await heldOf(r.roundId)).toMatchObject([{ hold_reason: "address" }]);
      await pg.query("update concierge.app_settings set value = '1' where key = 'connect_enabled'");

      expect(await fixHeldAddress({ userId: u, roundId: r.roundId, address: FIXED }, deps())).toMatchObject({ ok: true });
      expect(zinc.posts).toHaveLength(1);
      expect(zinc.posts[0].maxPrice).toBeLessThanOrEqual(held.max_price_cents);
      expect(zinc.requests.find((x) => x.method === "POST")?.body?.payment).toMatchObject({ mode: "connect", payment_method: `pm_${u}` });
      const after = (await pg.query("select max_charge_cents from concierge.orders where id = $1", [held.id])).rows[0];
      expect(after.max_charge_cents).toBeLessThanOrEqual(held.max_charge_cents);
    } finally {
      await pg.query("update concierge.app_settings set value = $1 where key = 'connect_enabled'", [connectBefore]);
    }
  });

  it("AC-16: the address email's link knows a round whose gift to the buyer or elsewhere was rejected, and keeps knowing", async () => {
    const u = await newUser();
    const other = await newUser();
    const r = await rejected(u);
    const store = createSupabaseNotifyStore(createClient<Database>(stack!.supabase!.url, stack!.supabase!.serviceRoleKey, { auth: { persistSession: false } }));
    expect(await store.roundAddressElsewhere(r.roundId, u)).toBe(true);
    expect(await store.roundAddressElsewhere(r.roundId, other)).toBe(false);
    await fixHeldAddress({ userId: u, roundId: r.roundId, address: FIXED }, deps());
    expect(await store.roundAddressElsewhere(r.roundId, u)).toBe(true);
    // A rejection of the person's own address keeps the person's page.
    const toPerson = await newRound(u);
    expect(await store.roundAddressElsewhere(toPerson.roundId, u)).toBe(false);
  });

  it("AC-17: events carry ids and codes only", async () => {
    const log = vi.spyOn(console, "log");
    try {
      const u = await newUser();
      const r = await rejected(u);
      await fixHeldAddress({ userId: u, roundId: r.roundId, address: { ...FIXED, line2: "Apt 3B", zip: "80230" } }, deps());
      await fixHeldAddress({ userId: u, roundId: r.roundId, address: FIXED }, deps());
      const lines = log.mock.calls.map((c) => String(c[0])).join("\n");
      expect(lines).toContain("order.address_fix_refused");
      expect(lines).toContain("order.address_fixed");
      for (const secret of ["Pine", "Morgan", "Denver", "80203", "80230", "Apt"]) expect(lines).not.toContain(secret);
    } finally {
      log.mockRestore();
    }
  });
});
