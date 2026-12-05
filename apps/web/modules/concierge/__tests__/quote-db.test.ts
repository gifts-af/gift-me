// A card buyer's quote for where the picks ship, on the real local database (E5): the tax,
// each pick's figures, the Total and "never more than" at the chosen ship-to's rate, the
// guards on whose round and ideas it is and on the address, and that a quote writes nothing,
// calls no vendor and never prices a typed ZIP from a list owner's shared address (T61, D38).
import { randomUUID } from "node:crypto";
import { createClient } from "@supabase/supabase-js";
import { Client } from "pg";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi, type MockInstance } from "vitest";
import type { Database } from "@gifts-af/core";
import { LOCAL_DB, localStack } from "../../../test/local-db";
import type { ShipTo } from "../purchase/approve";
import { quoteRound } from "../purchase/quote";

vi.mock("server-only", () => ({}));

const stack = await localStack({ api: true });
const supabase = stack?.supabase ?? null;
const SWITCHES = ["tax_by_address_enabled"];

const typed = (state: string, zip: string, city = "Town") => ({ firstName: "Ann", lastName: "Lee", line1: "1 Main St", line2: "", city, state, zip });
const NY = typed("NY", "12207", "Albany");
const OR = typed("OR", "97201", "Portland");
const LA = typed("LA", "70112", "New Orleans");

describe.skipIf(!stack)("quoteRound: a card buyer's picks at a ship-to (real local database)", () => {
  let pg: Client;
  const users: string[] = [];
  let was: { key: string; value: string }[];
  let log: MockInstance<typeof console.log>;

  beforeAll(async () => {
    pg = new Client({ connectionString: LOCAL_DB });
    await pg.connect();
    was = (await pg.query("select key, value::text from concierge.app_settings where key = any($1)", [SWITCHES])).rows;
    await pg.query("update concierge.app_settings set value = '1' where key = any($1)", [SWITCHES]);
  });
  afterAll(async () => {
    for (const { key, value } of was) await pg.query("update concierge.app_settings set value = $1::jsonb where key = $2", [value, key]);
    if (users.length) await pg.query("delete from auth.users where id = any($1::uuid[])", [users]);
    await pg.end();
  });
  beforeEach(() => {
    log = vi.spyOn(console, "log").mockImplementation(() => {});
  });
  afterEach(() => log.mockRestore());

  // Only the database: no Zinc client, so a quote has nothing it could call a vendor with.
  const deps = () => ({ db: createClient<Database>(supabase!.url, supabase!.serviceRoleKey, { auth: { persistSession: false } }), now: new Date() });
  const quote = (userId: string, roundId: string, ideaIds: string[], shipTo: ShipTo) => quoteRound(deps(), { userId, roundId, ideaIds, shipTo });

  // ─── fixtures ─────────────────────────────────────────────────────────────

  async function newUser(mode: "connect" | "zinc_wallet" | null = "connect"): Promise<string> {
    const id = randomUUID();
    users.push(id);
    await pg.query(
      `insert into auth.users (id, instance_id, aud, role, email, raw_user_meta_data, created_at, updated_at)
       values ($1, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', $2, '{}', now(), now())`,
      [id, `quote-${id}@example.com`],
    );
    if (mode) await pg.query("insert into concierge.accounts (user_id, funding_mode, paid_features, over_budget_pct) values ($1, $2, true, 10)", [id, mode]);
    return id;
  }

  /** The buyer's Settings address, in Texas. */
  async function settingsInTexas(userId: string, zip = "73301"): Promise<void> {
    await pg.query(
      `insert into public.account_addresses (user_id, recipient_first_name, recipient_last_name, address_line1, city, state, zip)
       values ($1, 'Bo', 'Lee', '9 Elm St', 'Austin', 'TX', $2)`,
      [userId, zip],
    );
  }

  async function person(userId: string): Promise<string> {
    return (await pg.query("insert into public.people (user_id, name, relationship) values ($1, 'Mary', 'friend') returning id", [userId])).rows[0].id;
  }

  /** The person's one Christmas occasion; several rounds of it, one a year. */
  async function christmas(userId: string, personId: string): Promise<string> {
    await pg.query("insert into concierge.occasions (user_id, person_id, kind) values ($1, $2, 'christmas') on conflict do nothing", [userId, personId]);
    return (await pg.query("select id from concierge.occasions where person_id = $1 and kind = 'christmas'", [personId])).rows[0].id;
  }
  let year = 2030;

  /** A round awaiting approval with one pick per price, each saved at the flat 8% with Zinc's $1.00 fee in its total. */
  async function round(userId: string, personId: string, budgetCents: number | null, prices: number[]): Promise<{ roundId: string; ideaIds: string[] }> {
    const r = await pg.query(
      `insert into concierge.gift_rounds (user_id, person_id, occasion_id, occasion_year, occasion_date, ship_by_deadline, budget_cents, status, next_action_at)
       values ($1, $2, $3, $5, current_date + 37, current_date + 30, $4, 'awaiting_approval', now() + interval '1 day') returning id`,
      [userId, personId, await christmas(userId, personId), budgetCents, year++],
    );
    const ideaIds: string[] = [];
    for (const [n, price] of prices.entries()) {
      const tax = Math.round((price * 8) / 100);
      const idea = await pg.query(
        `insert into concierge.gift_ideas (user_id, round_id, title, price_cents, est_shipping_cents, est_tax_cents, goods_cents, est_total_cents, rank, source)
         values ($1, $2, 'Gift', $3, 0, $4, $5, $6, $7, 'generated') returning id`,
        [userId, r.rows[0].id, price, tax, price + tax, price + tax + 100, n + 1],
      );
      ideaIds.push(idea.rows[0].id);
    }
    return { roundId: r.rows[0].id, ideaIds };
  }

  /** A list owner sharing an Austin address, and `personId` linked to their list. */
  async function shareWith(buyerId: string, personId: string, zip = "78701"): Promise<string> {
    const owner = await newUser(null);
    await pg.query(
      `insert into public.account_addresses (user_id, recipient_first_name, recipient_last_name, address_line1, city, state, zip, share_for_gifts)
       values ($1, 'Sam', 'Rivera', '44 Shared St', 'Austin', 'TX', $2, true)`,
      [owner, zip],
    );
    const list = await pg.query("insert into lists.lists (owner_id, title) values ($1, 'Birthday') returning id, share_token", [owner]);
    await pg.query("insert into lists.person_links (person_id, buyer_id, list_id, share_token) values ($1, $2, $3, $4)", [personId, buyerId, list.rows[0].id, list.rows[0].share_token]);
    await pg.query("update public.people set linked_user_id = $2 where id = $1", [personId, owner]);
    return owner;
  }

  /** A delivered order to owner O's shared address: tax $3.10 on $40.00 (7.75%). */
  async function deliveredToShared(userId: string, personId: string, ownerId: string, zip = "78701"): Promise<void> {
    const r = await pg.query(
      `insert into concierge.gift_rounds (user_id, person_id, occasion_id, occasion_year, occasion_date, ship_by_deadline, budget_cents, status, next_action_at)
       values ($1, $2, $3, $4, current_date + 37, current_date + 30, 5000, 'ordered', now()) returning id`,
      [userId, personId, await christmas(userId, personId), year++],
    );
    const idea = await pg.query(
      `insert into concierge.gift_ideas (user_id, round_id, title, price_cents, est_total_cents, rank, source, status)
       values ($1, $2, 'Mug', 4000, 4500, 1, 'generated', 'selected') returning id`,
      [userId, r.rows[0].id],
    );
    const order = await pg.query(
      `insert into concierge.orders (user_id, round_id, idea_id, funding_mode, max_price_cents, fee_cents, status, subtotal_cents, tax_cents,
                                     ship_to, ship_city, ship_state, address_source, address_owner_id)
       values ($1, $2, $3, 'zinc_wallet', 4500, 100, 'delivered', 4000, 310, 'recipient', 'Austin', 'TX', 'shared', $4) returning id`,
      [userId, r.rows[0].id, idea.rows[0].id, ownerId],
    );
    await pg.query(
      `insert into concierge.order_addresses (order_id, user_id, recipient_first_name, recipient_last_name, address_line1, city, state, zip, country)
       values ($1, $2, 'Sam', 'Rivera', '44 Shared St', 'Austin', 'TX', $3, 'US')`,
      [order.rows[0].id, userId, zip],
    );
  }

  /** Everything a quote could write: the buyer's ideas, orders, people and Settings address, and every cost row. */
  async function written(userId: string) {
    const q = async (sql: string) => (await pg.query(sql, [userId])).rows;
    return {
      ideas: await q("select id, status, est_tax_cents, goods_cents, est_total_cents, over_budget from concierge.gift_ideas where user_id = $1 order by id"),
      orders: await q("select id from concierge.orders where user_id = $1"),
      people: await q("select id, address_line1, state, zip from public.people where user_id = $1 order by id"),
      settings: await q("select state, zip from public.account_addresses where user_id = $1"),
      costs: (await pg.query("select count(*)::int as n from concierge.cost_events")).rows[0].n as number,
    };
  }

  // ─── the figures at each ship-to (the confirm screen's AC-9b to AC-9e) ────

  it("AC-9b, AC-9c, AC-9e: no budget, a $50.00 pick, priced at New York, my Texas address and Oregon", async () => {
    const u = await newUser();
    await settingsInTexas(u);
    const p = await person(u);
    const { roundId, ideaIds } = await round(u, p, null, [5000]);
    const before = await written(u);

    const ny = await quote(u, roundId, ideaIds, { kind: "recipient", address: NY });
    expect(ny).toEqual({
      picks: [{ ideaId: ideaIds[0], taxCents: 477, goodsCents: 5477, estTotalCents: 5577, chargeCents: 5821 }],
      totalCents: 5821,
      // No budget: the cap is the Total itself.
      capGoodsCents: 5477,
      neverMoreThanCents: 5821,
      fit: "within",
      taxSource: "state",
    });

    const me = await quote(u, roundId, ideaIds, { kind: "buyer" });
    expect(me).toMatchObject({ picks: [{ goodsCents: 5460 }], totalCents: 5804, neverMoreThanCents: 5804, taxSource: "state" });

    const oregon = await quote(u, roundId, ideaIds, { kind: "recipient", address: OR });
    expect(oregon).toMatchObject({ picks: [{ taxCents: 0, goodsCents: 5000 }], totalCents: 5330, neverMoreThanCents: 5330 });

    // AC-9d: back to New York, the same figures again.
    expect(await quote(u, roundId, ideaIds, { kind: "recipient", address: NY })).toEqual(ny);
    expect(await written(u)).toEqual(before);
  });

  it("AC-9g: past the allowance there's no cap to show: Louisiana puts a $90.00 pick over $93.00 + 10%", async () => {
    const u = await newUser();
    const p = await person(u);
    const { roundId, ideaIds } = await round(u, p, 9300, [9000]);

    expect(await quote(u, roundId, ideaIds, { kind: "recipient", address: LA })).toMatchObject({
      picks: [{ taxCents: 1002, goodsCents: 10002 }],
      totalCents: 10481,
      fit: "dropped",
      capGoodsCents: null,
      neverMoreThanCents: null,
    });
  });

  it("AC-9f: over the budget but within the allowance, it says over and still gives the cap", async () => {
    const u = await newUser();
    const p = await person(u);
    const { roundId, ideaIds } = await round(u, p, 10200, [9000]);

    const q = await quote(u, roundId, ideaIds, { kind: "recipient", address: LA });
    expect(q).toMatchObject({ totalCents: 10481, fit: "over", neverMoreThanCents: 10481 });
  });

  it("prices several picks in rank order and caps them together", async () => {
    const u = await newUser();
    const p = await person(u);
    const { roundId, ideaIds } = await round(u, p, null, [5000, 2000]);

    const q = await quote(u, roundId, [ideaIds[1], ideaIds[0]], { kind: "recipient", address: NY });
    if (typeof q === "string") throw new Error(q);
    expect(q.picks.map((x) => x.ideaId)).toEqual(ideaIds);
    expect(q.totalCents).toBe(q.picks.reduce((a, x) => a + x.chargeCents, 0));
    expect(q.neverMoreThanCents).toBe(q.totalCents);
  });

  it("a person with no address and no typed one has nothing to price at", async () => {
    const u = await newUser();
    const p = await person(u);
    const { roundId, ideaIds } = await round(u, p, null, [5000]);
    expect(await quote(u, roundId, ideaIds, { kind: "recipient" })).toBe("no_address");
    expect(await quote(u, roundId, ideaIds, { kind: "buyer" })).toBe("no_address");
  });

  // ─── the guards (AC-20) ───────────────────────────────────────────────────

  it("AC-20: another user's round, a foreign idea, a bad typed address, a typed address under a shared one, a wallet buyer", async () => {
    const u = await newUser();
    await settingsInTexas(u);
    const p = await person(u);
    const { roundId, ideaIds } = await round(u, p, null, [5000]);
    const other = await newUser();
    const otherRound = await round(other, await person(other), null, [5000]);
    const mineElsewhere = await round(u, p, null, [3000]);
    const before = await written(u);
    const otherBefore = await written(other);

    // Someone else's round, even with its own ideas, is not found.
    expect(await quote(u, otherRound.roundId, otherRound.ideaIds, { kind: "recipient", address: NY })).toBe("not_found");
    expect(await quote(u, randomUUID(), ideaIds, { kind: "recipient", address: NY })).toBe("not_found");
    // Ideas from another round, someone else's or an unknown one; none, or one twice.
    expect(await quote(u, roundId, [ideaIds[0], mineElsewhere.ideaIds[0]], { kind: "recipient", address: NY })).toBe("bad_ideas");
    expect(await quote(u, roundId, otherRound.ideaIds, { kind: "recipient", address: NY })).toBe("bad_ideas");
    expect(await quote(u, roundId, [randomUUID()], { kind: "recipient", address: NY })).toBe("bad_ideas");
    expect(await quote(u, roundId, [], { kind: "recipient", address: NY })).toBe("bad_ideas");
    expect(await quote(u, roundId, [ideaIds[0], ideaIds[0]], { kind: "recipient", address: NY })).toBe("bad_ideas");
    // A typed address that fails checkAddress, for the person, for me and as another address.
    for (const shipTo of [
      { kind: "recipient", address: typed("ZZ", "12207") },
      { kind: "buyer", address: typed("NY", "1220") },
      { kind: "other", address: { ...NY, line1: "" }, saveToPerson: false },
    ] satisfies ShipTo[]) {
      expect(await quote(u, roundId, ideaIds, shipTo)).toBe("no_address");
    }

    // A typed address for a person whose list owner shares one: refused, as destinationFor refuses it.
    const linked = await person(u);
    await shareWith(u, linked);
    const shared = await round(u, linked, null, [5000]);
    expect(await quote(u, shared.roundId, shared.ideaIds, { kind: "recipient", address: NY })).toBe("no_address");

    // A wallet buyer's screen keeps the saved estimate; an account with no row has no card.
    const wallet = await newUser("zinc_wallet");
    const w = await round(wallet, await person(wallet), null, [5000]);
    expect(await quote(wallet, w.roundId, w.ideaIds, { kind: "recipient", address: NY })).toBe("not_card");
    const rowless = await newUser(null);
    const n = await round(rowless, await person(rowless), null, [5000]);
    expect(await quote(rowless, n.roundId, n.ideaIds, { kind: "recipient", address: NY })).toBe("not_card");

    // Nothing written for either buyer, and no cost recorded.
    const after = await written(u);
    expect({ ...after, ideas: after.ideas.filter((i) => before.ideas.some((b) => b.id === i.id)), people: after.people.filter((x) => x.id !== linked) }).toEqual(before);
    expect(after.costs).toBe(before.costs);
    expect(await written(other)).toEqual({ ...otherBefore, costs: after.costs });
  });

  // ─── privacy (AC-24) ──────────────────────────────────────────────────────

  it("AC-24: typed ZIPs near a list owner's shared address price at the state rate, never the learned 7.75%", async () => {
    const u = await newUser();
    const p = await person(u);
    const linked = await person(u);
    const o = await shareWith(u, linked);
    await deliveredToShared(u, linked, o);
    const { roundId, ideaIds } = await round(u, p, null, [5000]);

    for (const zip of ["78701", "78702", "78704"]) {
      const address = typed("TX", zip, "Austin");
      for (const shipTo of [
        { kind: "recipient", address },
        { kind: "buyer", address },
        { kind: "other", address, saveToPerson: false },
      ] satisfies ShipTo[]) {
        expect(await quote(u, roundId, ideaIds, shipTo), `${shipTo.kind} ${zip}`).toMatchObject({ picks: [{ taxCents: 460 }], taxSource: "state" });
      }
    }

    // The person linked to O ships to O's address, so that order's rate is theirs.
    const own = await round(u, linked, null, [5000]);
    expect(await quote(u, own.roundId, own.ideaIds, { kind: "recipient" })).toMatchObject({ picks: [{ taxCents: 388 }], taxSource: "learned" });

    // Events carry ids and the rate's source only: no state, ZIP or street (E6).
    const events = JSON.stringify(log.mock.calls);
    expect(events).not.toMatch(/7870|Austin|Main St|Shared St|"TX"/);
  });
});
