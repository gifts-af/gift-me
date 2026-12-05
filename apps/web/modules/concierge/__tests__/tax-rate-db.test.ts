// Reading the tax rate for an address, and re-pricing a person's ideas from TypeScript, on the
// real local database (E5). The rate is picked in SQL (tax_rate_bps); these check the TypeScript
// side asks with the right place, above all that a list owner's shared address is asked as
// theirs and nothing else is (T61, D38), and that the re-price never fails an address save.
import { randomUUID } from "node:crypto";
import { createClient } from "@supabase/supabase-js";
import { Client } from "pg";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi, type MockInstance } from "vitest";
import { taxCentsAt, type Database } from "@gifts-af/core";
import { LOCAL_DB, localStack } from "../../../test/local-db";
import { destinationFor, type ShipTo } from "../purchase/approve";
import type { PurchaseDeps } from "../purchase/store";
import { destinationPlace, personTaxPlace, taxRateFor } from "../purchase/tax-rate";
import { repriceIdeas } from "../ideas/reprice";

vi.mock("server-only", () => ({}));

const stack = await localStack({ api: true });
const supabase = stack?.supabase ?? null;
const SWITCHES = ["tax_by_address_enabled"];

const TYPED = { firstName: "Ann", lastName: "Lee", line1: "1 Main St", line2: null, city: "Austin", state: "TX", zip: "78702" };

describe.skipIf(!stack)("the tax rate for an address (real local database)", () => {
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

  const client = () => createClient<Database>(supabase!.url, supabase!.serviceRoleKey, { auth: { persistSession: false } });
  const deps = (db = client()) => ({ db, now: new Date() });
  const events = () => log.mock.calls.map((c) => JSON.parse(String(c[0])) as Record<string, unknown>);

  // ─── fixtures ─────────────────────────────────────────────────────────────

  async function newUser(): Promise<string> {
    const id = randomUUID();
    users.push(id);
    await pg.query(
      `insert into auth.users (id, instance_id, aud, role, email, raw_user_meta_data, created_at, updated_at)
       values ($1, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', $2, '{}', now(), now())`,
      [id, `tax-rate-${id}@example.com`],
    );
    return id;
  }

  type Addr = { state: string; zip: string } | { partial: true } | null;
  async function person(userId: string, addr: Addr): Promise<string> {
    if (addr === null) {
      return (await pg.query("insert into public.people (user_id, name, relationship) values ($1, 'Mary', 'friend') returning id", [userId])).rows[0].id;
    }
    // A partial address: no ZIP, so it can't ship.
    const [state, zip] = "partial" in addr ? ["TX", null] : [addr.state, addr.zip];
    return (
      await pg.query(
        `insert into public.people (user_id, name, relationship, recipient_first_name, recipient_last_name, address_line1, city, state, zip, country)
         values ($1, 'Mary', 'friend', 'Mary', 'Allen', '12 Oak St', 'Town', $2, $3, 'US') returning id`,
        [userId, state, zip],
      )
    ).rows[0].id;
  }

  /** A list owner sharing an Austin 78701 address, and `personId` linked to their list. */
  async function shareWith(buyerId: string, personId: string): Promise<string> {
    const owner = await newUser();
    await pg.query(
      `insert into public.account_addresses (user_id, recipient_first_name, recipient_last_name, address_line1, city, state, zip, share_for_gifts)
       values ($1, 'Sam', 'Rivera', '44 Shared St', 'Austin', 'TX', '78701', true)`,
      [owner],
    );
    const list = await pg.query("insert into lists.lists (owner_id, title) values ($1, 'Birthday') returning id, share_token", [owner]);
    await pg.query("insert into lists.person_links (person_id, buyer_id, list_id, share_token) values ($1, $2, $3, $4)", [
      personId,
      buyerId,
      list.rows[0].id,
      list.rows[0].share_token,
    ]);
    await pg.query("update public.people set linked_user_id = $2 where id = $1", [personId, owner]);
    return owner;
  }

  /** A delivered order to `personId` with its address snapshot: tax `tax` on subtotal `subtotal`. */
  async function deliveredOrder(userId: string, personId: string, o: { tax: number; subtotal: number; state: string; zip: string; source: "own" | "shared"; ownerId: string | null }) {
    const occasion = await pg.query("insert into concierge.occasions (user_id, person_id, kind) values ($1, $2, 'christmas') returning id", [userId, personId]);
    const round = await pg.query(
      `insert into concierge.gift_rounds (user_id, person_id, occasion_id, occasion_year, occasion_date, ship_by_deadline, budget_cents, status, next_action_at)
       values ($1, $2, $3, 2030, current_date + 37, current_date + 30, 5000, 'ordered', now()) returning id`,
      [userId, personId, occasion.rows[0].id],
    );
    const idea = await pg.query(
      `insert into concierge.gift_ideas (user_id, round_id, title, price_cents, est_total_cents, rank, source, status)
       values ($1, $2, 'Mug', 4000, 4500, 1, 'generated', 'selected') returning id`,
      [userId, round.rows[0].id],
    );
    const order = await pg.query(
      `insert into concierge.orders (user_id, round_id, idea_id, funding_mode, max_price_cents, fee_cents, status, subtotal_cents, tax_cents,
                                     ship_to, ship_city, ship_state, address_source, address_owner_id,
                                     margin_cents, zinc_fee_cents, card_fee_bps, card_fee_fixed_cents, max_charge_cents, payment_method_id)
       values ($1, $2, $3, 'connect', 4500, 300, 'delivered', $4, $5, 'recipient', 'Austin', $6, $7, $8, 100, 100, 290, 30, 4900, 'pm_unused') returning id`,
      [userId, round.rows[0].id, idea.rows[0].id, o.subtotal, o.tax, o.state, o.source, o.ownerId],
    );
    await pg.query(
      `insert into concierge.order_addresses (order_id, user_id, recipient_first_name, recipient_last_name, address_line1, city, state, zip, country)
       values ($1, $2, 'Mary', 'Allen', '12 Oak St', 'Austin', $3, $4, 'US')`,
      [order.rows[0].id, userId, o.state, o.zip],
    );
  }

  // ─── the arithmetic matches SQL ───────────────────────────────────────────

  it("AC-23: taxCentsAt and concierge.tax_cents agree to the cent, halves rounded up", async () => {
    const cases: [number, number][] = [
      [5000, 957],
      [5000, 920],
      [9000, 1113],
      [9000, 1003],
      [5000, 0],
      [1, 5000],
      [12345, 875],
      [99999, 2000],
    ];
    for (const [price, bps] of cases) {
      const sql = (await pg.query("select concierge.tax_cents($1, $2) as t", [price, bps])).rows[0].t as number;
      expect(taxCentsAt(price, bps), `${price} at ${bps}`).toBe(sql);
    }
    expect(taxCentsAt(5000, 957)).toBe(479);
  });

  // ─── taxRateFor ───────────────────────────────────────────────────────────

  it("no address is the flat rate; a Texas ZIP with no orders is Texas plus the buffer", async () => {
    const u = await newUser();
    await expect(taxRateFor(deps(), u, null)).resolves.toEqual({ bps: 800, source: "flat" });
    await expect(taxRateFor(deps(), u, { state: "TX", zip: "78701", sharedOwnerId: null })).resolves.toEqual({ bps: 920, source: "state" });
    await expect(taxRateFor(deps(), u, { state: "OR", zip: "97201", sharedOwnerId: null })).resolves.toEqual({ bps: 0, source: "state" });
  });

  it("throws when the database refuses", async () => {
    const db = client();
    const broken = {
      ...db,
      schema: () => ({ rpc: async () => ({ data: null, error: { message: "down", code: "XX000" } }) }),
    } as unknown as typeof db;
    await expect(taxRateFor(deps(broken), randomUUID(), { state: "TX", zip: "78701", sharedOwnerId: null })).rejects.toThrow();
  });

  it("AC-24: an order to owner O's shared 78701 address teaches a rate only for O's shared address", async () => {
    const u = await newUser();
    const p = await person(u, null);
    const o = await shareWith(u, p);
    const other = await newUser();
    await deliveredOrder(u, p, { tax: 310, subtotal: 4000, state: "TX", zip: "78701", source: "shared", ownerId: o });

    for (const zip of ["78701", "78702", "78704"]) {
      await expect(taxRateFor(deps(), u, { state: "TX", zip, sharedOwnerId: null }), zip).resolves.toEqual({ bps: 920, source: "state" });
    }
    await expect(taxRateFor(deps(), u, { state: "TX", zip: "78701", sharedOwnerId: o })).resolves.toEqual({ bps: 775, source: "learned" });
    await expect(taxRateFor(deps(), u, { state: "TX", zip: "78701", sharedOwnerId: other })).resolves.toEqual({ bps: 920, source: "state" });
  });

  // ─── destinationPlace ─────────────────────────────────────────────────────

  it("destinationPlace sets sharedOwnerId only for a list owner's shared address", async () => {
    const u = await newUser();
    await pg.query(
      `insert into public.account_addresses (user_id, recipient_first_name, recipient_last_name, address_line1, city, state, zip)
       values ($1, 'Bo', 'Lee', '9 Elm St', 'Albany', 'NY', '12207')`,
      [u],
    );
    const plain = await person(u, null);
    const linked = await person(u, null);
    const o = await shareWith(u, linked);
    const d = deps() as unknown as PurchaseDeps;
    const at = async (personId: string, shipTo: ShipTo) => {
      const dest = await destinationFor(d, u, personId, shipTo);
      if (!dest) throw new Error("no destination");
      return destinationPlace(dest);
    };

    expect(await at(plain, { kind: "recipient", address: TYPED })).toEqual({ state: "TX", zip: "78702", sharedOwnerId: null });
    expect(await at(plain, { kind: "buyer", address: { ...TYPED, state: "WA", zip: "98101" } })).toEqual({ state: "WA", zip: "98101", sharedOwnerId: null });
    expect(await at(plain, { kind: "buyer" })).toEqual({ state: "NY", zip: "12207", sharedOwnerId: null });
    expect(await at(linked, { kind: "other", address: { ...TYPED, zip: "78701" }, saveToPerson: false })).toEqual({ state: "TX", zip: "78701", sharedOwnerId: null });
    expect(await at(linked, { kind: "recipient" })).toEqual({ state: "TX", zip: "78701", sharedOwnerId: o });
  });

  // ─── personTaxPlace ───────────────────────────────────────────────────────

  it("personTaxPlace: the person's own address, a list owner's shared one, else null", async () => {
    const u = await newUser();
    const own = await person(u, { state: "CA", zip: "94110" });
    const none = await person(u, null);
    const partial = await person(u, { partial: true });
    const linked = await person(u, null);
    const o = await shareWith(u, linked);

    expect(await personTaxPlace(deps(), own)).toEqual({ state: "CA", zip: "94110", sharedOwnerId: null });
    expect(await personTaxPlace(deps(), none)).toBeNull();
    expect(await personTaxPlace(deps(), partial)).toBeNull();
    expect(await personTaxPlace(deps(), randomUUID())).toBeNull();
    expect(await personTaxPlace(deps(), linked)).toEqual({ state: "TX", zip: "78701", sharedOwnerId: o });
  });

  // ─── repriceIdeas ─────────────────────────────────────────────────────────

  /** A round's proposed idea and a Gift ideas one, both $50.00 saved at the flat 8% with $1.00 of fee. */
  async function ideasFor(userId: string, personId: string): Promise<string[]> {
    const occasion = await pg.query("insert into concierge.occasions (user_id, person_id, kind) values ($1, $2, 'christmas') returning id", [userId, personId]);
    const round = await pg.query(
      `insert into concierge.gift_rounds (user_id, person_id, occasion_id, occasion_year, occasion_date, ship_by_deadline, budget_cents, status, next_action_at)
       values ($1, $2, $3, 2030, current_date + 37, current_date + 30, 10000, 'awaiting_approval', now() + interval '1 day') returning id`,
      [userId, personId, occasion.rows[0].id],
    );
    const ids: string[] = [];
    for (const [roundId, pid] of [
      [round.rows[0].id, null],
      [null, personId],
    ]) {
      const idea = await pg.query(
        `insert into concierge.gift_ideas (user_id, round_id, person_id, title, price_cents, est_shipping_cents, est_tax_cents, goods_cents, est_total_cents, rank, source)
         values ($1, $2, $3, 'Gift', 5000, 0, 400, 5400, 5500, 1, 'generated') returning id`,
        [userId, roundId, pid],
      );
      ids.push(idea.rows[0].id);
    }
    return ids;
  }
  const totals = async (ids: string[]) =>
    (await pg.query("select est_tax_cents, goods_cents, est_total_cents from concierge.gift_ideas where id = any($1) order by id", [ids])).rows;

  it("repriceIdeas re-prices a California person's proposed ideas at 10.03% and logs ids and tax_source only", async () => {
    const u = await newUser();
    const p = await person(u, { state: "CA", zip: "94110" });
    const ids = await ideasFor(u, p);

    await expect(repriceIdeas(deps(), { userId: u, personId: p })).resolves.toBe(2);

    expect(await totals(ids)).toEqual([
      { est_tax_cents: 502, goods_cents: 5502, est_total_cents: 5602 },
      { est_tax_cents: 502, goods_cents: 5502, est_total_cents: 5602 },
    ]);
    expect(events()).toEqual([{ event: "ideas.repriced", at: expect.any(String), user_id: u, person_id: p, ideas: 2, tax_source: "state" }]);
  });

  it("AC-17: repriceIdeas resolves when the re-price fails, logging ids and the error's code only", async () => {
    const u = await newUser();
    const p = await person(u, { state: "CA", zip: "94110" });
    const ids = await ideasFor(u, p);
    const db = client();
    const real = db.schema.bind(db);
    const broken = new Proxy(db, {
      get(target, prop, receiver) {
        if (prop !== "schema") return Reflect.get(target, prop, receiver);
        return (name: "concierge") => {
          const s = real(name);
          return new Proxy(s, {
            get(t, q, r) {
              const v = Reflect.get(t, q, r);
              if (q !== "rpc") return v;
              return (fn: string, args: unknown) =>
                fn === "reprice_person_ideas" ? Promise.resolve({ data: null, error: { message: "boom 94110", code: "XX000" } }) : (v as (f: string, a: unknown) => unknown).call(t, fn, args);
            },
          });
        };
      },
    });

    await expect(repriceIdeas(deps(broken), { userId: u, personId: p })).resolves.toBeNull();

    expect(await totals(ids)).toEqual([
      { est_tax_cents: 400, goods_cents: 5400, est_total_cents: 5500 },
      { est_tax_cents: 400, goods_cents: 5400, est_total_cents: 5500 },
    ]);
    expect(events()).toEqual([{ event: "ideas.reprice_failed", at: expect.any(String), user_id: u, person_id: p, name: "Error", code: "XX000" }]);
    expect(JSON.stringify(events())).not.toMatch(/94110|CA|boom/);
  });

  it("AC-17: repriceIdeas resolves when the rate can't be read", async () => {
    const u = await newUser();
    const p = await person(u, { state: "CA", zip: "94110" });
    const db = client();
    const broken = { ...db, rpc: db.rpc.bind(db), from: db.from.bind(db), schema: () => ({ rpc: async () => ({ data: null, error: { message: "down", code: "XX000" } }) }) } as unknown as typeof db;

    await expect(repriceIdeas(deps(broken), { userId: u, personId: p })).resolves.toBeNull();
    expect(events()).toEqual([{ event: "ideas.reprice_failed", at: expect.any(String), user_id: u, person_id: p, name: "Error", code: "XX000" }]);
  });
});
