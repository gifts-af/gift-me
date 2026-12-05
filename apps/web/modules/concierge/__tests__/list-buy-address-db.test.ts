// An address typed on the Buy sheet, for the person or as "My address", through Buy (checkGift)
// and Buy now (buyGift) on the real local database (E5), with only Zinc and the email service
// faked. Where it ships, what's saved and when, and what's refused are the money and privacy path
// itself: ALL-213's server path (destinationFor, saveDestination) with list buy's own guard.
import { randomUUID } from "node:crypto";
import { createClient } from "@supabase/supabase-js";
import { Client } from "pg";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi, type MockInstance } from "vitest";
import { addDays, parseDate, type Database } from "@gifts-af/core";
import { LOCAL_DB, localStack } from "../../../test/local-db";
import type { Channel } from "../notify/channels";
import { createSupabaseNotifyStore } from "../notify/store";
import type { ShipTo } from "../purchase/approve";
import { buyGift, checkGift, type GiftSource, type ListBuyDeps, type ListBuyView } from "../purchase/list-buy";
import { advanceRound, type EngineDeps } from "../rounds/engine";
import { createSupabaseRoundStore } from "../rounds/store";
import { connectKey } from "../zinc/orders";
import { FakeZinc } from "./fake-zinc";

vi.mock("server-only", () => ({}));

const stack = await localStack({ api: true });
const BASE = "https://giftsaf.test";
const APP_KEY = `zn_test_app_${randomUUID()}`;
const SWITCHES = ["list_buy_enabled", "direct_buy_enabled", "zinc_ordering_enabled", "connect_enabled"];
const ASIN = "B0ADDRESS1";
const OTHER_ASIN = "B0ADDRESS2";
const PASSWORD = "local-only-password";

/** An address typed for Jordan; every part distinctive, so a leak into an event is found (E6). */
const TYPED = { firstName: "Rowan", lastName: "Quillfeather", line1: "7 Juniperhollow Ave", line2: null, city: "Portland", state: "OR", zip: "97205" };
/** One typed as "My address". */
const MINE = { firstName: "Bexley", lastName: "Marchbank", line1: "5 Wrenfield Rd", line2: null, city: "Toledo", state: "OH", zip: "43604" };
const ADDRESS_TEXT = ["Rowan", "Quillfeather", "Juniperhollow", "Portland", "97205", "Bexley", "Marchbank", "Wrenfield", "Toledo", "43604"];

describe.skipIf(!stack)("an address typed on the Buy sheet (real local database, fake Zinc)", () => {
  const s = stack?.supabase;
  const admin = s ? createClient<Database>(s.url, s.serviceRoleKey, { auth: { persistSession: false, autoRefreshToken: false } }) : null;
  let pg: Client;
  const users: string[] = [];
  let zinc: FakeZinc;
  let was: { key: string; value: string }[];
  let log: MockInstance<typeof console.log>;
  let today: string;
  const mail: { to: string; subject: string }[] = [];
  const told = vi.fn<(roundId: string) => Promise<unknown>>(async () => "advanced");

  beforeAll(async () => {
    pg = new Client({ connectionString: LOCAL_DB });
    await pg.connect();
    was = (await pg.query("select key, value::text from concierge.app_settings where key = any($1)", [SWITCHES])).rows;
    today = (await pg.query("select ((now() at time zone 'utc')::date)::text as d")).rows[0].d;
  });
  afterAll(async () => {
    for (const { key, value } of was) await pg.query("update concierge.app_settings set value = $1::jsonb where key = $2", [value, key]);
    for (const id of users) await admin!.auth.admin.deleteUser(id);
    await pg.end();
  });
  beforeEach(async () => {
    for (const key of SWITCHES) await pg.query("update concierge.app_settings set value = '1'::jsonb where key = $1", [key]);
    zinc = new FakeZinc((key) => key === APP_KEY);
    zinc.catalog.set(`amazon:${ASIN}`, { priceCents: 2400 });
    zinc.catalog.set(`amazon:${OTHER_ASIN}`, { priceCents: 1599 });
    told.mockClear();
    mail.length = 0;
    log = vi.spyOn(console, "log").mockImplementation(() => {});
  });
  afterEach(() => {
    log.mockRestore();
  });

  const allEvents = () => log.mock.calls.map((c) => JSON.parse(String(c[0])) as Record<string, unknown>);
  const events = (name: string) => allEvents().filter((e) => e.event === name);
  const lookups = () => zinc.requests.filter((r) => r.method === "GET" && (r.path.startsWith("/products") || r.path === "/retailers/check")).length;

  const db = () => createClient<Database>(s!.url, s!.serviceRoleKey, { auth: { persistSession: false } });
  const deps = (over: Partial<ListBuyDeps> = {}): ListBuyDeps => {
    const http = { base: "https://zinc.test", timeoutMs: 1000, fetch: zinc.fetch };
    return {
      db: db(),
      http,
      env: "test",
      webhookBaseUrl: BASE,
      now: new Date(),
      settings: { feeCents: 100, marginPct: 10 },
      advanceRound: told,
      sleep: async () => {},
      clock: () => 0,
      connectKey: connectKey(APP_KEY),
      lookup: { http, key: APP_KEY },
      recordCost: async () => {},
      ...over,
    };
  };

  // ─── fixtures ─────────────────────────────────────────────────────────────

  type User = { id: string; email: string };
  async function newUser(o: { card?: boolean } = {}): Promise<User> {
    const email = `list-buy-address-${randomUUID()}@example.test`;
    const { data, error } = await admin!.auth.admin.createUser({ email, password: PASSWORD, email_confirm: true });
    if (error) throw error;
    users.push(data.user.id);
    if (o.card ?? true) {
      await pg.query(
        `insert into concierge.accounts (user_id, paid_features, buyer_phone, funding_mode, stripe_customer_id, stripe_payment_method_id, over_budget_pct)
         values ($1, false, '5555550100', 'connect', $2, $3, 20)`,
        [data.user.id, `cus_${data.user.id}`, `pm_${data.user.id}`],
      );
    }
    return { id: data.user.id, email };
  }

  /** Jordan, the buyer's person, with no address unless asked, a birthday 30 days out, and their list linked. */
  async function jordan(buyer: User, o: { address?: boolean } = {}) {
    const owner = await newUser({ card: false });
    const list = await pg.query("insert into lists.lists (owner_id, title) values ($1, 'Jordan''s list') returning id, share_token", [owner.id]);
    const itemIds: string[] = [];
    for (const [i, asin] of [ASIN, OTHER_ASIN].entries()) {
      const item = await pg.query(
        "insert into lists.list_items (list_id, position, name, price_cents, product_url, asin) values ($1, $2, $3, 2400, $4, $5) returning id",
        [list.rows[0].id, i, `Gift ${i + 1}`, `https://www.amazon.com/dp/${asin}`, asin],
      );
      itemIds.push(item.rows[0].id);
    }
    const person = o.address
      ? await pg.query(
          `insert into public.people (user_id, name, relationship, recipient_first_name, recipient_last_name, address_line1, city, state, zip, country)
           values ($1, 'Jordan', 'friend', 'Jordan', 'Allen', '12 Oak St', 'Dayton', 'OH', '45402', 'US') returning id`,
          [buyer.id],
        )
      : await pg.query("insert into public.people (user_id, name, relationship) values ($1, 'Jordan', 'friend') returning id", [buyer.id]);
    const personId = person.rows[0].id as string;
    await pg.query("insert into lists.person_links (person_id, buyer_id, list_id, share_token) values ($1, $2, $3, $4)", [
      personId,
      buyer.id,
      list.rows[0].id,
      list.rows[0].share_token,
    ]);
    const d = parseDate(addDays(today, 30));
    const birthday = (
      await pg.query("insert into concierge.occasions (user_id, person_id, kind, month, day) values ($1, $2, 'birthday', $3, $4) returning id", [buyer.id, personId, d.month, d.day])
    ).rows[0].id as string;
    return { personId, birthday, owner, listId: list.rows[0].id as string, itemIds };
  }
  type Person = Awaited<ReturnType<typeof jordan>>;

  /** Jordan's list owner starts sharing their address for gifts (T61). */
  async function shareAddress(j: Person) {
    await pg.query(
      `insert into public.account_addresses (user_id, recipient_first_name, recipient_last_name, address_line1, city, state, zip, share_for_gifts)
       values ($1, 'Sam', 'Rivera', '44 Shared St', 'Akron', 'OH', '44301', true)`,
      [j.owner.id],
    );
    await pg.query("update public.people set linked_user_id = $2 where id = $1", [j.personId, j.owner.id]);
  }
  const saveSettings = (buyer: User) =>
    pg.query(
      `insert into public.account_addresses (user_id, recipient_first_name, recipient_last_name, address_line1, city, state, zip)
       values ($1, 'Bo', 'Buyer', '9 Home Rd', 'Columbus', 'OH', '43215')`,
      [buyer.id],
    );

  /** A saved gift, saved as the signed-in buyer (the save trigger checks auth.uid()). */
  async function savedGift(buyer: User, j: Person) {
    await pg.query("begin");
    await pg.query("select set_config('request.jwt.claims', $1, true)", [JSON.stringify({ sub: buyer.id, role: "authenticated" })]);
    const r = await pg.query("insert into concierge.saved_gifts (user_id, person_id, name, product_url) values ($1, $2, 'A saved gift', $3) returning id", [
      buyer.id,
      j.personId,
      "https://www.amazon.com/dp/B0ADDRESS3",
    ]);
    await pg.query("commit");
    zinc.catalog.set("amazon:B0ADDRESS3", { priceCents: 1999 });
    return r.rows[0].id as string;
  }

  const list = (j: Person, i = 0): GiftSource => ({ kind: "list", listItemId: j.itemIds[i] });

  async function viewFor(buyer: User, j: Person, source: GiftSource, over: Partial<ListBuyDeps> = {}): Promise<ListBuyView> {
    const v = await checkGift({ userId: buyer.id, personId: j.personId, source }, deps(over));
    if (!("checkId" in v)) throw new Error(`Buy refused: ${JSON.stringify(v)}`);
    return v;
  }
  const buyNow = (buyer: User, j: Person, v: ListBuyView, shipTo: ShipTo, over: Partial<ListBuyDeps> = {}) =>
    buyGift(
      { userId: buyer.id, personId: j.personId, source: v.gift.source, occasionId: v.occasionId, checkId: v.checkId, overBudgetConfirmed: true, shipTo, giftMessage: null, shownMaxCents: v.neverMoreThanCents },
      deps(over),
    );

  const ordersOf = async (personId: string) =>
    (
      await pg.query(
        `select o.id, o.status::text as status, o.hold_reason, o.round_id, o.ship_to, o.address_source, x.address_line1, x.city
           from concierge.orders o join concierge.gift_rounds r on r.id = o.round_id
           left join concierge.order_addresses x on x.order_id = o.id
          where r.person_id = $1 order by o.created_at`,
        [personId],
      )
    ).rows;
  const personAddress = async (personId: string) =>
    (await pg.query("select recipient_first_name, address_line1, city, state, zip from public.people where id = $1", [personId])).rows[0];
  const settingsAddress = async (userId: string) =>
    (await pg.query("select address_line1, city, share_for_gifts from public.account_addresses where user_id = $1", [userId])).rows;
  const NO_ADDRESS = { recipient_first_name: null, address_line1: null, city: null, state: null, zip: null };

  /** A client whose buy_list_gift call runs `first` just before it: something changes mid-buy. */
  function racing(first: () => Promise<unknown>) {
    const real = db();
    return new Proxy(real, {
      get(target, prop, receiver) {
        if (prop !== "schema") return Reflect.get(target, prop, receiver);
        return (name: string) => {
          const schema = target.schema(name as "concierge");
          return new Proxy(schema, {
            get(sc, p, r) {
              if (p !== "rpc") return Reflect.get(sc, p, r);
              return async (called: string, args: Record<string, unknown>) => {
                if (called === "buy_list_gift") await first();
                return (sc.rpc as (f: string, a: unknown) => PromiseLike<unknown>).call(sc, called, args);
              };
            },
          });
        };
      },
    }) as ReturnType<typeof db>;
  }

  /** The engine as the job route wires it, so telling the buyer sends a real notification. */
  function engineDeps(): EngineDeps {
    const channel: Channel = {
      name: "email",
      send: async (email) => {
        mail.push({ to: email.to, subject: email.subject });
        return { ok: true as const, id: `msg-${mail.length}` };
      },
    };
    const d = db();
    const now = new Date();
    return {
      clock: () => 0,
      store: createSupabaseRoundStore(d),
      notify: { store: createSupabaseNotifyStore(d), channels: [channel], baseUrl: BASE, now },
      now,
      generateIdeas: async () => ({ status: "off" }),
      zinc: null,
    };
  }

  // ─── Buy: where it can ship ───────────────────────────────────────────────

  it("with no address anywhere the check opens, and shipTo has neither (AC-1)", async () => {
    const buyer = await newUser();
    const j = await jordan(buyer);
    const v = await viewFor(buyer, j, list(j));
    expect(v.shipTo).toEqual({ recipient: null, buyer: null });
    expect(lookups()).toBe(1);

    // With an address in Settings, the person still has none (AC-1b): the page defaults to them.
    await saveSettings(buyer);
    expect((await viewFor(buyer, j, list(j))).shipTo).toEqual({ recipient: null, buyer: { city: "Columbus", state: "OH" } });
  });

  it("a list-owner-shared address reads as shared (AC-4b)", async () => {
    const buyer = await newUser();
    const own = await jordan(buyer, { address: true });
    expect((await viewFor(buyer, own, list(own))).shipTo.recipient).toEqual({ city: "Dayton", state: "OH", shared: false });

    const j = await jordan(buyer);
    await shareAddress(j);
    expect((await viewFor(buyer, j, list(j))).shipTo.recipient).toEqual({ city: "Akron", state: "OH", shared: true });
  });

  // ─── Buy now: a typed address ─────────────────────────────────────────────

  it("an address typed for the person is ordered to them and saved on them before placing (AC-3)", async () => {
    const buyer = await newUser();
    const j = await jordan(buyer);
    const v = await viewFor(buyer, j, list(j));
    const result = await buyNow(buyer, j, v, { kind: "recipient", address: TYPED });
    expect(result).toMatchObject({ ok: true, outcome: { status: "ordered" } });
    expect(await ordersOf(j.personId)).toEqual([
      expect.objectContaining({ ship_to: "recipient", address_source: "own", address_line1: TYPED.line1, city: "Portland" }),
    ]);
    // Placing read it back from the person, so it was saved before.
    expect(zinc.posts).toEqual([expect.objectContaining({ city: "Portland" })]);
    expect(await personAddress(j.personId)).toEqual({ recipient_first_name: "Rowan", address_line1: TYPED.line1, city: "Portland", state: "OR", zip: "97205" });

    // The same for a direct buy of a saved gift.
    const k = await jordan(buyer);
    const id = await savedGift(buyer, k);
    const w = await viewFor(buyer, k, { kind: "saved", savedGiftId: id });
    expect(w.shipTo).toEqual({ recipient: null, buyer: null });
    zinc.posts = [];
    expect(await buyNow(buyer, k, w, { kind: "recipient", address: TYPED })).toMatchObject({ ok: true, outcome: { status: "ordered" } });
    expect(await ordersOf(k.personId)).toEqual([expect.objectContaining({ ship_to: "recipient", address_source: "own", city: "Portland" })]);
    expect(zinc.posts).toEqual([expect.objectContaining({ city: "Portland" })]);
    expect(await personAddress(k.personId)).toMatchObject({ address_line1: TYPED.line1, city: "Portland" });
  });

  it("My address typed with none in Settings: ordered to the buyer and saved; with one saved meanwhile, address_changed (AC-4, AC-7b)", async () => {
    const buyer = await newUser();
    const j = await jordan(buyer);
    const v = await viewFor(buyer, j, list(j));
    expect(await buyNow(buyer, j, v, { kind: "buyer", address: MINE })).toMatchObject({ ok: true, outcome: { status: "ordered" } });
    expect(await ordersOf(j.personId)).toEqual([expect.objectContaining({ ship_to: "buyer", address_source: "own", address_line1: MINE.line1, city: "Toledo" })]);
    expect(zinc.posts).toEqual([expect.objectContaining({ city: "Toledo" })]);
    expect(await settingsAddress(buyer.id)).toEqual([{ address_line1: MINE.line1, city: "Toledo", share_for_gifts: false }]);
    // The person's own entry is untouched.
    expect(await personAddress(j.personId)).toEqual(NO_ADDRESS);

    // Another buyer types theirs, but Settings got one in another tab after Buy.
    const other = await newUser();
    const k = await jordan(other);
    const w = await viewFor(other, k, list(k));
    await saveSettings(other);
    zinc.posts = [];
    const before = lookups();
    expect(await buyNow(other, k, w, { kind: "buyer", address: MINE })).toEqual({ ok: false, error: "address_changed" });
    expect(lookups()).toBe(before);
    expect(await ordersOf(k.personId)).toEqual([]);
    expect(zinc.posts).toEqual([]);
    expect(await settingsAddress(other.id)).toEqual([{ address_line1: "9 Home Rd", city: "Columbus", share_for_gifts: false }]);
  });

  it("no address, or a forged bad one, is no_address before the check is used (AC-5)", async () => {
    const buyer = await newUser();
    const j = await jordan(buyer);
    const v = await viewFor(buyer, j, list(j));
    const before = lookups();
    for (const shipTo of [
      { kind: "recipient" },
      { kind: "buyer" },
      { kind: "recipient", address: { ...TYPED, state: "Oregon" } },
      { kind: "buyer", address: { ...MINE, zip: "4360" } },
    ] as ShipTo[]) {
      expect(await buyNow(buyer, j, v, shipTo)).toEqual({ ok: false, error: "no_address" });
    }
    expect(lookups()).toBe(before);
    expect(await ordersOf(j.personId)).toEqual([]);
    expect(await personAddress(j.personId)).toEqual(NO_ADDRESS);
    expect(await settingsAddress(buyer.id)).toEqual([]);
    // The check wasn't used: Buy now with a good address still buys on it.
    expect(await buyNow(buyer, j, v, { kind: "recipient", address: TYPED })).toMatchObject({ ok: true });
  });

  it("a claimed refusal saves nothing, typed for the person or for me (AC-6)", async () => {
    const buyer = await newUser();
    for (const shipTo of [
      { kind: "recipient", address: TYPED },
      { kind: "buyer", address: MINE },
    ] as ShipTo[]) {
      const j = await jordan(buyer);
      const v = await viewFor(buyer, j, list(j));
      // Someone else claims it inside Buy now's transaction, which rolls back.
      const claim = () => pg.query("insert into lists.gift_claims (item_id, claimer_id, claimer_name) values ($1, $2, 'Sam')", [j.itemIds[0], j.owner.id]);
      expect(await buyNow(buyer, j, v, shipTo, { db: racing(claim) })).toMatchObject({ ok: false, error: "claimed" });
      expect(await ordersOf(j.personId)).toEqual([]);
      expect(await personAddress(j.personId)).toEqual(NO_ADDRESS);
      expect(await settingsAddress(buyer.id)).toEqual([]);
    }
    expect(zinc.posts).toEqual([]);
  });

  it("an address saved on the person after Buy now's checks is kept, never overwritten by the typed one; the gift is still bought", async () => {
    const buyer = await newUser();
    const j = await jordan(buyer);
    const v = await viewFor(buyer, j, list(j));
    // Saved in another tab inside Buy now, after its address_changed check.
    const otherTab = () =>
      pg.query("update public.people set recipient_first_name = 'Jordan', recipient_last_name = 'Allen', address_line1 = '12 Oak St', city = 'Dayton', state = 'OH', zip = '45402', country = 'US' where id = $1", [
        j.personId,
      ]);
    const result = await buyNow(buyer, j, v, { kind: "recipient", address: TYPED }, { db: racing(otherTab) });
    expect(result).toMatchObject({ ok: true });
    expect(await personAddress(j.personId)).toEqual({ recipient_first_name: "Jordan", address_line1: "12 Oak St", city: "Dayton", state: "OH", zip: "45402" });
    const [o] = await ordersOf(j.personId);
    expect(o).toMatchObject({ ship_to: "recipient", address_source: "own" });
    const kept = events("order.person_address_kept");
    expect(kept).toEqual([expect.objectContaining({ person_id: j.personId })]);
    for (const text of ["Rowan", "Juniperhollow", "Portland", "97205", "Oak St", "Dayton"]) expect(JSON.stringify(kept)).not.toContain(text);
  });

  it("an address saved on the person, or a shared one appearing, meanwhile is address_changed and saves nothing (AC-7)", async () => {
    const buyer = await newUser();
    // Saved on Jordan in another tab after Buy.
    const j = await jordan(buyer);
    const v = await viewFor(buyer, j, list(j));
    await pg.query("update public.people set recipient_first_name = 'Jordan', recipient_last_name = 'Allen', address_line1 = '12 Oak St', city = 'Dayton', state = 'OH', zip = '45402' where id = $1", [
      j.personId,
    ]);
    const before = lookups();
    expect(await buyNow(buyer, j, v, { kind: "recipient", address: TYPED })).toEqual({ ok: false, error: "address_changed" });
    expect(await ordersOf(j.personId)).toEqual([]);
    expect(await personAddress(j.personId)).toMatchObject({ address_line1: "12 Oak St", city: "Dayton" });
    // Refused before Buy now's checks: no lookup counted.
    expect(lookups()).toBe(before);

    // Jordan's list owner started sharing one: address_changed too, never no_address, so the page reloads.
    const k = await jordan(buyer);
    const w = await viewFor(buyer, k, list(k));
    await shareAddress(k);
    const again = lookups();
    expect(await buyNow(buyer, k, w, { kind: "recipient", address: TYPED })).toEqual({ ok: false, error: "address_changed" });
    expect(lookups()).toBe(again);
    expect(await ordersOf(k.personId)).toEqual([]);
    expect(await personAddress(k.personId)).toEqual(NO_ADDRESS);
    expect(zinc.posts).toEqual([]);
  });

  it("if saving the typed address fails, the gift is held for an address, the buyer is emailed, and the next Buy for that occasion is needs_you (AC-9)", async () => {
    const buyer = await newUser();
    const j = await jordan(buyer);
    const v = await viewFor(buyer, j, list(j));
    // Deliberate fault injection on the real database: only the people update fails, as an outage
    // would; everything else, the purchase included, runs for real (E5).
    const real = db();
    const refused = { data: null, error: { code: "XX000", message: "down" } };
    const failedUpdate: Record<string, unknown> = {
      eq: () => failedUpdate,
      is: () => failedUpdate,
      select: () => failedUpdate,
      then: (resolve: (r: typeof refused) => unknown) => Promise.resolve(refused).then(resolve),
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
    }) as ReturnType<typeof db>;
    // Telling the buyer runs the real engine, which emails them.
    const engine = engineDeps();
    told.mockImplementation((roundId: string) => advanceRound(roundId, engine, { justPlaced: true }));

    const result = await buyNow(buyer, j, v, { kind: "recipient", address: TYPED }, { db: peopleWontSave });
    expect(result).toMatchObject({ ok: true, outcome: { status: "held", reason: "address" } });
    expect(zinc.posts).toEqual([]);
    const [o] = await ordersOf(j.personId);
    expect(o).toMatchObject({ status: "held", hold_reason: "address", ship_to: "recipient" });
    expect(await personAddress(j.personId)).toEqual(NO_ADDRESS);
    expect(events("order.address_save_failed")).toEqual([expect.objectContaining({ round_id: o.round_id, to: "person" })]);
    const notes = (await pg.query("select kind from concierge.notifications where round_id = $1", [o.round_id])).rows;
    expect(notes).toEqual([{ kind: "hold_address" }]);
    expect(mail.filter((m) => m.to === buyer.email)).toHaveLength(1);

    // The next Buy for that occasion waits on the buyer.
    const w = await viewFor(buyer, j, list(j, 1));
    expect(w.occasions.find((x) => x.occasionId === j.birthday)).toMatchObject({ roundId: o.round_id, blocked: "needs_you" });
  });

  it("events carry no address text (AC-10)", async () => {
    const buyer = await newUser();
    const j = await jordan(buyer);
    const v = await viewFor(buyer, j, list(j));
    expect(await buyNow(buyer, j, v, { kind: "recipient", address: TYPED })).toMatchObject({ ok: true });
    const k = await jordan(buyer);
    const w = await viewFor(buyer, k, list(k));
    expect(await buyNow(buyer, k, w, { kind: "buyer", address: MINE })).toMatchObject({ ok: true });
    // A refusal, and a kept Settings address, log too.
    const m = await jordan(buyer);
    const x = await viewFor(buyer, m, list(m));
    expect(await buyNow(buyer, m, x, { kind: "buyer", address: MINE })).toEqual({ ok: false, error: "address_changed" });

    const logged = allEvents().filter((e) => /^(list_buy|order)\./.test(String(e.event)));
    expect(logged.length).toBeGreaterThan(0);
    const written = JSON.stringify(logged);
    for (const text of ADDRESS_TEXT) expect(written).not.toContain(text);
  });
});
