// Buying an AI idea or a saved gift straight (the direct buy, T111): Buy (checkGift) and Buy now
// (buyGift) on the real local database (E5), with only Zinc and the email service faked. The money
// path is real: the counted checks, buy_direct_gift's one transaction, placing, the caps. Also the
// list buy's new guards: no check is taken for a gift we can't buy (AC-3), and a product already
// on its way to the person is refused before any lookup.
import { randomUUID } from "node:crypto";
import { createClient } from "@supabase/supabase-js";
import { Client } from "pg";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi, type MockInstance } from "vitest";
import { addDays, chargeCents, parseDate, type Database, type FeeInputs } from "@gifts-af/core";
import { LOCAL_DB, localStack } from "../../../test/local-db";
import type { Channel } from "../notify/channels";
import { createSupabaseNotifyStore } from "../notify/store";
import { buyGift, checkGift, directBuyOpen, listBuyOpen, type GiftSource, type ListBuyDeps, type ListBuyView } from "../purchase/list-buy";
import { quoteFailedOrder, replaceFailedOrder, replacementMaxCents } from "../purchase/replace";
import type { EngineDeps } from "../rounds/engine";
import { tellOrdered } from "../rounds/money-path";
import { createSupabaseRoundStore } from "../rounds/store";
import { connectKey } from "../zinc/orders";
import { FakeZinc } from "./fake-zinc";

vi.mock("server-only", () => ({}));

const stack = await localStack({ api: true });
const BASE = "https://giftsaf.test";
const APP_KEY = `zn_test_app_${randomUUID()}`;
const SWITCHES = ["list_buy_enabled", "direct_buy_enabled", "zinc_ordering_enabled", "connect_enabled"];
const ASIN = "B0DIRECT01";
const OTHER_ASIN = "B0DIRECT02";
const PASSWORD = "local-only-password";
/** Ids an event may carry (E6): never a name, an address, a link or a title. */
const ID_FIELDS = ["event", "at", "user_id", "person_id", "round_id", "idea_id", "order_id", "list_item_id", "occasion_id", "check_id", "source", "source_id", "reason", "alert", "lookups", "cents", "name", "kind", "code", "status", "tax_source"];

describe.skipIf(!stack)("buying an AI idea or a saved gift straight (real local database, fake Zinc)", () => {
  const s = stack?.supabase;
  const admin = s ? createClient<Database>(s.url, s.serviceRoleKey, { auth: { persistSession: false, autoRefreshToken: false } }) : null;
  let pg: Client;
  const users: string[] = [];
  let zinc: FakeZinc;
  let was: { key: string; value: string }[];
  let log: MockInstance<typeof console.log>;
  let fees: FeeInputs;
  let today: string;
  const costs: { userId: string | null; kind: string; cents: number }[] = [];
  const mail: { to: string; subject: string }[] = [];
  const advanceRound = vi.fn(async () => "advanced");

  beforeAll(async () => {
    pg = new Client({ connectionString: LOCAL_DB });
    await pg.connect();
    was = (await pg.query("select key, value::text from concierge.app_settings where key = any($1)", [SWITCHES])).rows;
    today = (await pg.query("select ((now() at time zone 'utc')::date)::text as d")).rows[0].d;
    const n = async (key: string) => Number((await pg.query("select concierge.setting_int($1) as v", [key])).rows[0].v);
    fees = {
      marginCents: (await n("fee_part_ai_cents")) + (await n("fee_part_running_cents")),
      zincFeeCents: await n("zinc_fee_cents"),
      cardFeeBps: await n("card_fee_bps"),
      cardFeeFixedCents: await n("card_fee_fixed_cents"),
    };
  });
  afterAll(async () => {
    for (const { key, value } of was) await pg.query("update concierge.app_settings set value = $1::jsonb where key = $2", [value, key]);
    for (const id of users) await admin!.auth.admin.deleteUser(id);
    await pg.end();
  });
  beforeEach(async () => {
    for (const key of SWITCHES) await setSwitch(key, true);
    zinc = new FakeZinc((key) => key === APP_KEY);
    zinc.catalog.set(`amazon:${ASIN}`, { priceCents: 2400 });
    zinc.catalog.set(`amazon:${OTHER_ASIN}`, { priceCents: 1599 });
    costs.length = 0;
    advanceRound.mockClear();
    log = vi.spyOn(console, "log").mockImplementation(() => {});
  });
  afterEach(() => {
    // Every event is ids only (E6).
    for (const e of allEvents()) {
      if (!String(e.event).startsWith("list_buy.")) continue;
      for (const k of Object.keys(e)) expect(ID_FIELDS, `${String(e.event)} carries ${k}`).toContain(k);
    }
    log.mockRestore();
  });

  const setSwitch = (key: string, on: boolean) => pg.query("update concierge.app_settings set value = $1::jsonb where key = $2", [on ? "1" : "0", key]);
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
      advanceRound,
      sleep: async () => {},
      clock: () => 0,
      connectKey: connectKey(APP_KEY),
      lookup: { http, key: APP_KEY },
      recordCost: async (c) => void costs.push(c),
      ...over,
    };
  };

  // ─── fixtures ─────────────────────────────────────────────────────────────

  type User = { id: string; email: string };
  async function newUser(o: { card?: boolean } = {}): Promise<User> {
    const email = `direct-buy-${randomUUID()}@example.test`;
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

  const dateIn = (n: number) => addDays(today, n);
  /** Katie, with a birthday 30 days out and an anniversary 45 days out; no list unless asked. */
  async function katie(buyer: User, o: { budget?: number } = {}) {
    const person = await pg.query(
      `insert into public.people (user_id, name, relationship, recipient_first_name, recipient_last_name, address_line1, city, state, zip, country)
       values ($1, 'Katie', 'friend', 'Katie', 'Allen', '12 Oak St', 'Dayton', 'OH', '45402', 'US') returning id`,
      [buyer.id],
    );
    const personId = person.rows[0].id as string;
    const occasion = async (kind: string, n: number) => {
      const d = parseDate(dateIn(n));
      return (
        await pg.query("insert into concierge.occasions (user_id, person_id, kind, month, day) values ($1, $2, $3, $4, $5) returning id", [buyer.id, personId, kind, d.month, d.day])
      ).rows[0].id as string;
    };
    const birthday = await occasion("birthday", 30);
    const anniversary = await occasion("anniversary", 45);
    if (o.budget !== undefined) {
      await pg.query("insert into concierge.budgets (user_id, person_id, occasion_kind, amount_cents) values ($1, $2, 'birthday', $3)", [buyer.id, personId, o.budget]);
    }
    return { personId, birthday, anniversary };
  }
  type Person = Awaited<ReturnType<typeof katie>>;

  /** Katie's own list, linked to her, with these gifts on it. */
  async function linkList(buyer: User, k: Person, gifts: { name: string; url: string; asin?: string | null; priceCents?: number }[]) {
    const owner = await newUser({ card: false });
    const list = await pg.query("insert into lists.lists (owner_id, title) values ($1, 'Katie''s list') returning id, share_token", [owner.id]);
    const itemIds: string[] = [];
    for (const [i, g] of gifts.entries()) {
      const item = await pg.query(
        "insert into lists.list_items (list_id, position, name, price_cents, product_url, asin) values ($1, $2, $3, $4, $5, $6) returning id",
        [list.rows[0].id, i, g.name, g.priceCents ?? 1148, g.url, g.asin ?? null],
      );
      itemIds.push(item.rows[0].id);
    }
    await pg.query("insert into lists.person_links (person_id, buyer_id, list_id, share_token) values ($1, $2, $3, $4)", [k.personId, buyer.id, list.rows[0].id, list.rows[0].share_token]);
    return itemIds;
  }

  /** An AI idea on Gift ideas (no round), as an idea run saves one. */
  async function aiIdea(buyer: User, k: Person, asin = ASIN, title = "Cast iron skillet") {
    const r = await pg.query(
      `insert into concierge.gift_ideas (user_id, person_id, round_id, title, retailer, product_url, retailer_product_id, offer_id, price_cents,
                                         est_total_cents, goods_cents, handling_days_max, delivery_days_min, delivery_days_max, rank, source, reason)
       values ($1, $2, null, $3, 'amazon', $4, $5, $6, 2400, 2600, 2500, 1, 2, 4, 1, 'generated', 'She cooks') returning id`,
      [buyer.id, k.personId, title, `https://www.amazon.com/dp/${asin}`, asin, `off_${asin}`],
    );
    return r.rows[0].id as string;
  }

  /** A saved gift, as Saved gifts saves one: a typed name, maybe a link, maybe an ASIN. */
  async function savedGift(buyer: User, k: Person, o: { url?: string | null; asin?: string | null; name?: string; priceCents?: number | null } = {}) {
    // The save trigger checks the row is the signed-in user's (auth.uid()), so it's saved as them.
    await pg.query("begin");
    await pg.query("select set_config('request.jwt.claims', $1, true)", [JSON.stringify({ sub: buyer.id, role: "authenticated" })]);
    const r = await pg.query(
      "insert into concierge.saved_gifts (user_id, person_id, name, product_url, retailer_product_id, price_cents) values ($1, $2, $3, $4, $5, $6) returning id",
      [buyer.id, k.personId, o.name ?? "Katie's skillet", o.url === undefined ? `https://www.amazon.com/Lodge-Skillet/dp/${ASIN}?ref=x` : o.url, o.asin ?? null, o.priceCents ?? null],
    );
    await pg.query("commit");
    return r.rows[0].id as string;
  }

  const idea = (id: string): GiftSource => ({ kind: "idea", ideaId: id });
  const saved = (id: string): GiftSource => ({ kind: "saved", savedGiftId: id });

  const orders = async (roundId: string) =>
    (
      await pg.query(
        "select id, status, failure_type, resolved, list_buy, max_price_cents, max_charge_cents, idea_id from concierge.orders where round_id = $1 order by created_at, id",
        [roundId],
      )
    ).rows;
  const ideaRow = async (id: string) => (await pg.query("select * from concierge.gift_ideas where id = $1", [id])).rows[0];
  const roundsOf = async (personId: string) => (await pg.query("select id, occasion_id, status::text as status from concierge.gift_rounds where person_id = $1", [personId])).rows;
  const checksOf = async (userId: string) => (await pg.query("select * from concierge.list_buy_checks where user_id = $1 order by created_at", [userId])).rows;
  const check = async (id: string) => (await pg.query("select * from concierge.list_buy_checks where id = $1", [id])).rows[0];
  const claims = async (itemId: string) => (await pg.query("select claimer_id, for_order from lists.gift_claims where item_id = $1", [itemId])).rows;

  async function viewFor(buyer: User, k: Person, source: GiftSource, over: Partial<ListBuyDeps> = {}): Promise<ListBuyView> {
    const v = await checkGift({ userId: buyer.id, personId: k.personId, source }, deps(over));
    if (!("checkId" in v)) throw new Error(`Buy refused: ${JSON.stringify(v)}`);
    return v;
  }
  const buyNow = (buyer: User, k: Person, v: ListBuyView, o: { occasionId?: string; confirmed?: boolean } = {}, over: Partial<ListBuyDeps> = {}) =>
    buyGift(
      {
        userId: buyer.id,
        personId: k.personId,
        // Buy now sends back what the Buy page was for, which may be a list gift (on_list).
        source: v.gift.source,
        occasionId: o.occasionId ?? v.occasionId,
        checkId: v.checkId,
        overBudgetConfirmed: o.confirmed ?? true,
        shipTo: { kind: "recipient" },
        giftMessage: null,
        // What the Buy page shows, as the sheet sends it.
        shownMaxCents: v.neverMoreThanCents,
      },
      deps(over),
    );

  // ─── a saved gift, end to end ─────────────────────────────────────────────

  it("a saved Amazon gift with no saved ASIN: priced live from its link, bought as a direct list_buy order with no claim, cap ≤ M, its own ordered email (AC-7, AC-8, AC-10)", async () => {
    const buyer = await newUser();
    const k = await katie(buyer);
    const id = await savedGift(buyer, k);

    const v = await viewFor(buyer, k, saved(id));
    expect(lookups()).toBe(1);
    expect(v.gift).toMatchObject({ source: { kind: "saved", savedGiftId: id }, title: "Katie's skillet", store: "Amazon", priced: "live" });
    expect(v.quote.totalCents).toBe(chargeCents(v.quote.goodsCents, fees));
    expect(v.neverMoreThanCents).toBe(chargeCents(Math.floor((v.quote.goodsCents * 110) / 100), fees));
    expect(v.occasions.map((o) => o.occasionId)).toEqual([k.birthday, k.anniversary]);
    expect(await check(v.checkId)).toMatchObject({ source: "saved", source_id: id, list_item_id: null, retailer_product_id: ASIN, shown_max_cents: v.neverMoreThanCents });
    // Nothing but the check is saved.
    expect(await roundsOf(k.personId)).toEqual([]);

    const result = await buyNow(buyer, k, v);
    expect(result).toMatchObject({ ok: true, outcome: { status: "ordered", title: "Katie's skillet" } });
    if (!result.ok) return;
    expect(lookups()).toBe(2);
    const [o] = await orders(result.roundId);
    expect(o).toMatchObject({ list_buy: true, status: "placing" });
    expect(o.max_charge_cents).toBeLessThanOrEqual(v.neverMoreThanCents);
    expect(await ideaRow(o.idea_id)).toMatchObject({ source: "direct", list_item_id: null, reason: null, retailer: "Amazon", retailer_product_id: ASIN, title: "Katie's skillet" });
    // A saved gift stays saved.
    expect((await pg.query("select 1 from concierge.saved_gifts where id = $1", [id])).rowCount).toBe(1);
    expect((await check(v.checkId)).bought_at).not.toBeNull();
    expect(events("list_buy.bought")).toEqual([expect.objectContaining({ source: "saved", source_id: id, round_id: result.roundId, order_id: o.id })]);

    // Its own "ordered" email.
    await pg.query("select concierge.settle_order($1, $2, 'placed', 'failed', $3::jsonb)", [buyer.id, o.id, JSON.stringify({ provider_order_id: randomUUID(), total_cents: 2600 })]);
    await tellOrdered(result.roundId, engineDeps());
    expect(await sends(result.roundId)).toContain(`ordered:${o.id}`);
  });

  it("an AI idea bought, then the same product as a saved gift: already_bought before any check or lookup (AC-9)", async () => {
    const buyer = await newUser();
    const k = await katie(buyer);
    const ideaId = await aiIdea(buyer, k);
    const v = await viewFor(buyer, k, idea(ideaId));
    expect(v.gift).toMatchObject({ source: { kind: "idea", ideaId }, title: "Cast iron skillet", priced: "live" });
    const result = await buyNow(buyer, k, v);
    expect(result).toMatchObject({ ok: true });

    // The same ASIN, saved in lower case: still the same product.
    const savedId = await savedGift(buyer, k, { asin: ASIN.toLowerCase() });
    zinc.requests = [];
    const checksBefore = (await checksOf(buyer.id)).length;
    expect(await checkGift({ userId: buyer.id, personId: k.personId, source: saved(savedId) }, deps())).toEqual({ ok: false, error: "already_bought" });
    expect(lookups()).toBe(0);
    expect(await checksOf(buyer.id)).toHaveLength(checksBefore);
  });

  it("two Buy nows on one view (two tabs): one order, the second refused", async () => {
    const buyer = await newUser();
    const k = await katie(buyer);
    const ideaId = await aiIdea(buyer, k);
    const a = await viewFor(buyer, k, idea(ideaId));
    const b = await viewFor(buyer, k, idea(ideaId));
    expect(await buyNow(buyer, k, a)).toMatchObject({ ok: true });
    expect(await buyNow(buyer, k, b, { occasionId: k.anniversary })).toMatchObject({ ok: false, error: "already_bought" });
    const all = await pg.query("select o.id from concierge.orders o join concierge.gift_rounds r on r.id = o.round_id where r.person_id = $1", [k.personId]);
    expect(all.rowCount).toBe(1);
  });

  // ─── the switch ───────────────────────────────────────────────────────────

  it("direct_buy_enabled 0 refuses Buy and Buy now with nothing written or looked up (AC-13)", async () => {
    const buyer = await newUser();
    const k = await katie(buyer);
    const ideaId = await aiIdea(buyer, k);
    const v = await viewFor(buyer, k, idea(ideaId));
    await setSwitch("direct_buy_enabled", false);
    zinc.requests = [];
    const checksBefore = (await checksOf(buyer.id)).length;
    expect(await checkGift({ userId: buyer.id, personId: k.personId, source: idea(ideaId) }, deps())).toEqual({ ok: false, error: "off" });
    expect(await buyNow(buyer, k, v)).toEqual({ ok: false, error: "off" });
    expect(lookups()).toBe(0);
    expect(await roundsOf(k.personId)).toEqual([]);
    expect(await checksOf(buyer.id)).toHaveLength(checksBefore);
    expect((await check(v.checkId)).used_at).toBeNull();
  });

  it("directBuyOpen: a card buyer with both switches on; never with direct_buy_enabled 0 or without a card", async () => {
    const buyer = await newUser();
    const walletUser = await newUser({ card: false });
    expect(await directBuyOpen(deps(), buyer.id)).toBe(true);
    expect(await directBuyOpen(deps(), walletUser.id)).toBe(false);
    await setSwitch("direct_buy_enabled", false);
    expect(await directBuyOpen(deps(), buyer.id)).toBe(false);
    // The list buy stays open.
    expect(await listBuyOpen(deps(), buyer.id)).toBe(true);
    expect(lookups()).toBe(0);
  });

  it("list_buy_enabled 0 refuses a direct buy too (AC-13)", async () => {
    const buyer = await newUser();
    const k = await katie(buyer);
    const ideaId = await aiIdea(buyer, k);
    await setSwitch("list_buy_enabled", false);
    expect(await checkGift({ userId: buyer.id, personId: k.personId, source: idea(ideaId) }, deps())).toEqual({ ok: false, error: "off" });
    expect(lookups()).toBe(0);
  });

  // ─── gifts we can't buy: no check taken (AC-3, owner decision A) ─────────

  it("a saved gift on a check-only store is refused whatever price was typed, with no check taken and no Zinc call", async () => {
    const buyer = await newUser();
    const k = await katie(buyer);
    const id = await savedGift(buyer, k, { url: "https://www.target.com/p/fuzzy-socks", priceCents: 1800 });
    zinc.products.set("https://www.target.com/p/fuzzy-socks", { priceCents: 1800 });
    expect(await checkGift({ userId: buyer.id, personId: k.personId, source: saved(id) }, deps())).toEqual({ ok: false, error: "unsupported" });
    expect(lookups()).toBe(0);
    expect(await checksOf(buyer.id)).toEqual([]);
  });

  it("a saved gift with no link is unsupported, with no check taken", async () => {
    const buyer = await newUser();
    const k = await katie(buyer);
    const id = await savedGift(buyer, k, { url: null });
    expect(await checkGift({ userId: buyer.id, personId: k.personId, source: saved(id) }, deps())).toEqual({ ok: false, error: "unsupported" });
    expect(await checksOf(buyer.id)).toEqual([]);
  });

  it("a list gift whose route is refused (another Amazon marketplace) takes no check (AC-3)", async () => {
    const buyer = await newUser();
    const k = await katie(buyer);
    const [itemId] = await linkList(buyer, k, [{ name: "Tea", url: `https://www.amazon.co.uk/dp/${ASIN}`, asin: ASIN }]);
    expect(await checkGift({ userId: buyer.id, personId: k.personId, source: { kind: "list", listItemId: itemId } }, deps())).toEqual({ ok: false, error: "unsupported" });
    expect(lookups()).toBe(0);
    expect(await checksOf(buyer.id)).toEqual([]);
  });

  it("a list gift on a check-only store with no list price takes no check (AC-3)", async () => {
    const buyer = await newUser();
    const k = await katie(buyer);
    const [itemId] = await linkList(buyer, k, [{ name: "Socks", url: "https://www.target.com/p/fuzzy-socks", priceCents: 0 }]);
    expect(await checkGift({ userId: buyer.id, personId: k.personId, source: { kind: "list", listItemId: itemId } }, deps())).toEqual({ ok: false, error: "unsupported" });
    expect(await checksOf(buyer.id)).toEqual([]);
  });

  it("a list gift whose product is already on its way to the person (a direct buy): already_bought before any check or lookup", async () => {
    const buyer = await newUser();
    const k = await katie(buyer);
    const ideaId = await aiIdea(buyer, k);
    expect(await buyNow(buyer, k, await viewFor(buyer, k, idea(ideaId)))).toMatchObject({ ok: true });
    // The list gains the same product afterwards.
    const [itemId] = await linkList(buyer, k, [{ name: "Skillet", url: `https://www.amazon.com/dp/${ASIN}`, asin: ASIN }]);
    zinc.requests = [];
    const checksBefore = (await checksOf(buyer.id)).length;
    expect(await checkGift({ userId: buyer.id, personId: k.personId, source: { kind: "list", listItemId: itemId } }, deps())).toEqual({ ok: false, error: "already_bought" });
    expect(lookups()).toBe(0);
    expect(await checksOf(buyer.id)).toHaveLength(checksBefore);
  });

  // ─── a product on their list becomes the list buy (AC-9) ──────────────────

  it("a saved gift that's on Katie's linked list is bought as that list gift, so it's claimed", async () => {
    const buyer = await newUser();
    const k = await katie(buyer);
    const [itemId] = await linkList(buyer, k, [{ name: "Lodge skillet", url: `https://www.amazon.com/dp/${ASIN}`, asin: ASIN }]);
    const id = await savedGift(buyer, k);
    const v = await viewFor(buyer, k, saved(id));
    expect(v.gift.source).toEqual({ kind: "list", listItemId: itemId });
    expect(await check(v.checkId)).toMatchObject({ source: "list", list_item_id: itemId });
    const result = await buyNow(buyer, k, v);
    expect(result).toMatchObject({ ok: true });
    if (!result.ok) return;
    const [o] = await orders(result.roundId);
    expect(await ideaRow(o.idea_id)).toMatchObject({ source: "list", list_item_id: itemId });
    expect(await claims(itemId)).toEqual([{ claimer_id: buyer.id, for_order: true }]);
  });

  it("a saved gift whose list twin someone else claimed is refused as claimed, with no check or lookup", async () => {
    const buyer = await newUser();
    const k = await katie(buyer);
    const [itemId] = await linkList(buyer, k, [{ name: "Lodge skillet", url: `https://www.amazon.com/dp/${ASIN}`, asin: ASIN }]);
    const other = await newUser({ card: false });
    await pg.query("insert into lists.gift_claims (item_id, claimer_id, claimer_name) values ($1, $2, 'Bea')", [itemId, other.id]);
    const id = await savedGift(buyer, k);
    expect(await checkGift({ userId: buyer.id, personId: k.personId, source: saved(id) }, deps())).toEqual({ ok: false, error: "claimed" });
    expect(lookups()).toBe(0);
    expect(await checksOf(buyer.id)).toEqual([]);
  });

  it("the product went onto Katie's list between Buy and Buy now: on_list, nothing written or looked up", async () => {
    const buyer = await newUser();
    const k = await katie(buyer);
    const id = await savedGift(buyer, k);
    const v = await viewFor(buyer, k, saved(id));
    await linkList(buyer, k, [{ name: "Lodge skillet", url: `https://www.amazon.com/dp/${ASIN}`, asin: ASIN }]);
    zinc.requests = [];
    expect(await buyNow(buyer, k, v)).toEqual({ ok: false, error: "on_list" });
    expect(lookups()).toBe(0);
    expect(await roundsOf(k.personId)).toEqual([]);
    expect((await check(v.checkId)).used_at ?? null).toBeNull();
  });

  it("an AI idea and a saved gift of one product, both on Buy pages: the second Buy now is refused, one order", async () => {
    const buyer = await newUser();
    const k = await katie(buyer);
    const ideaId = await aiIdea(buyer, k);
    const savedId = await savedGift(buyer, k);
    const a = await viewFor(buyer, k, idea(ideaId));
    const b = await viewFor(buyer, k, saved(savedId));
    expect(await buyNow(buyer, k, a)).toMatchObject({ ok: true });
    zinc.requests = [];
    expect(await buyNow(buyer, k, b, { occasionId: k.anniversary })).toEqual({ ok: false, error: "already_bought" });
    expect(lookups()).toBe(0);
    const all = await pg.query("select o.id from concierge.orders o join concierge.gift_rounds r on r.id = o.round_id where r.person_id = $1", [k.personId]);
    expect(all.rowCount).toBe(1);
  });

  it("the AI idea names another product by Buy now's lookup: the SQL's `changed` ends as unsupported with an alert, no fresh check, and tapping again looks nothing up", async () => {
    const buyer = await newUser();
    const k = await katie(buyer);
    const ideaId = await aiIdea(buyer, k);
    const v = await viewFor(buyer, k, idea(ideaId));
    // An idea run lands mid-lookup: the idea now names another product.
    const swapping = async (...a: Parameters<typeof zinc.fetch>) => {
      await pg.query("update concierge.gift_ideas set retailer_product_id = $1 where id = $2", [OTHER_ASIN, ideaId]);
      return zinc.fetch(...a);
    };
    const lookup = { http: { base: "https://zinc.test", timeoutMs: 1000, fetch: swapping }, key: APP_KEY };
    expect(await buyNow(buyer, k, v, {}, { lookup })).toEqual({ ok: false, error: "unsupported" });
    expect(await checksOf(buyer.id)).toHaveLength(1);
    expect(events("list_buy.refused")).toEqual([expect.objectContaining({ reason: "unsupported", alert: true })]);
    zinc.requests = [];
    expect(await buyNow(buyer, k, v)).toEqual({ ok: false, error: "unsupported" });
    expect(lookups()).toBe(0);
    expect(await roundsOf(k.personId)).toEqual([]);
  });

  // Buy now's end for this one is the store-key migration's (#277, pgTAP): the shared local
  // database may carry it while CI for this branch doesn't.
  it("a saved gift whose ASIN was saved in lower case is priced as that product, not refused", async () => {
    const buyer = await newUser();
    const k = await katie(buyer);
    const id = await savedGift(buyer, k, { asin: ASIN.toLowerCase() });
    const v = await viewFor(buyer, k, saved(id));
    expect(await check(v.checkId)).toMatchObject({ source: "saved", retailer_product_id: ASIN });
    expect(lookups()).toBe(1);
  });

  // ─── stores other than Amazon ─────────────────────────────────────────────

  /** An AI idea from Walmart, as Zinc names the store ("walmart"); its link names item `linkId`. */
  async function walmartIdea(buyer: User, k: Person, o: { storedId: string; linkId: string }) {
    const r = await pg.query(
      `insert into concierge.gift_ideas (user_id, person_id, round_id, title, retailer, product_url, retailer_product_id, offer_id, price_cents,
                                         est_total_cents, goods_cents, handling_days_max, delivery_days_min, delivery_days_max, rank, source, reason)
       values ($1, $2, null, 'Blue mug', 'walmart', $3, $4, null, 1200, 1400, 1300, 1, 2, 4, 1, 'generated', 'She likes blue') returning id`,
      [buyer.id, k.personId, `https://www.walmart.com/ip/Blue-Mug/${o.linkId}`, o.storedId],
    );
    return r.rows[0].id as string;
  }

  it("a Walmart AI idea whose saved id isn't its link's product: unsupported before any check or lookup", async () => {
    const buyer = await newUser();
    const k = await katie(buyer);
    zinc.catalog.set("walmart:123", { priceCents: 1200 });
    const ideaId = await walmartIdea(buyer, k, { storedId: "999", linkId: "123" });
    expect(await checkGift({ userId: buyer.id, personId: k.personId, source: idea(ideaId) }, deps())).toEqual({ ok: false, error: "unsupported" });
    expect(lookups()).toBe(0);
    expect(await checksOf(buyer.id)).toEqual([]);
  });

  // Buy now's end for this one is the store-key migration's too (#277): until it, the SQL reads
  // "walmart" and "walmart.com" as two stores, and Buy now ends as unsupported (the test above).
  it("a Walmart AI idea with its store saved as 'walmart' is priced from its walmart.com link, not refused", async () => {
    const buyer = await newUser();
    const k = await katie(buyer);
    zinc.catalog.set("walmart:123", { priceCents: 1200 });
    const ideaId = await walmartIdea(buyer, k, { storedId: "123", linkId: "123" });
    const v = await viewFor(buyer, k, idea(ideaId));
    expect(v.gift).toMatchObject({ source: { kind: "idea", ideaId }, store: "walmart.com" });
    expect(lookups()).toBe(1);
  });

  it("a saved Walmart gift on Katie's list under another link to the same item is bought as that list gift", async () => {
    const buyer = await newUser();
    const k = await katie(buyer);
    zinc.catalog.set("walmart:123", { priceCents: 1200 });
    const [itemId] = await linkList(buyer, k, [{ name: "Blue mug", url: "https://www.walmart.com/ip/Blue-Mug/123", priceCents: 1200 }]);
    const id = await savedGift(buyer, k, { url: "https://www.walmart.com/ip/123", name: "Mug" });
    const v = await viewFor(buyer, k, saved(id));
    expect(v.gift.source).toEqual({ kind: "list", listItemId: itemId });
  });

  it("a product delivered for this occasion this year: Buy now refuses already_bought before any lookup", async () => {
    const buyer = await newUser();
    const k = await katie(buyer);
    const ideaId = await aiIdea(buyer, k);
    const first = await buyNow(buyer, k, await viewFor(buyer, k, idea(ideaId)));
    if (!first.ok) throw new Error(JSON.stringify(first));
    await pg.query("update concierge.orders set status = 'delivered' where round_id = $1", [first.roundId]);
    const savedId = await savedGift(buyer, k);
    // Delivered, so not on its way: Buy prices it (another occasion could still have it).
    const v = await viewFor(buyer, k, saved(savedId));
    zinc.requests = [];
    expect(await buyNow(buyer, k, v, { occasionId: v.occasionId })).toEqual({ ok: false, error: "already_bought" });
    expect(lookups()).toBe(0);
  });

  // ─── gone, not yours ──────────────────────────────────────────────────────

  it("an idea run replaced the AI idea between Buy and Buy now: gone, nothing written", async () => {
    const buyer = await newUser();
    const k = await katie(buyer);
    const ideaId = await aiIdea(buyer, k);
    const v = await viewFor(buyer, k, idea(ideaId));
    await pg.query("delete from concierge.gift_ideas where id = $1", [ideaId]);
    expect(await buyNow(buyer, k, v)).toEqual({ ok: false, error: "gone" });
    expect(await roundsOf(k.personId)).toEqual([]);
  });

  it("an AI idea whose arrive-by passed everywhere is gone at Buy; one due yesterday in UTC is still on offer (T120)", async () => {
    const buyer = await newUser();
    const k = await katie(buyer);
    // One clock for the dates and the Buy, so the test can't straddle midnight UTC.
    const now = new Date();
    const day = (n: number) => new Date(now.getTime() + n * 86_400_000).toISOString().slice(0, 10);
    const old = await aiIdea(buyer, k);
    await pg.query("update concierge.gift_ideas set arrive_by = $2 where id = $1", [old, day(-2)]);
    expect(await checkGift({ userId: buyer.id, personId: k.personId, source: idea(old) }, deps({ now }))).toEqual({ ok: false, error: "gone" });
    expect(lookups()).toBe(0);
    await pg.query("delete from concierge.gift_ideas where id = $1", [old]);
    const recent = await aiIdea(buyer, k);
    await pg.query("update concierge.gift_ideas set arrive_by = $2 where id = $1", [recent, day(-1)]);
    await viewFor(buyer, k, idea(recent), { now });
  });

  it("a saved gift removed between Buy and Buy now: gone", async () => {
    const buyer = await newUser();
    const k = await katie(buyer);
    const id = await savedGift(buyer, k);
    const v = await viewFor(buyer, k, saved(id));
    await pg.query("delete from concierge.saved_gifts where id = $1", [id]);
    expect(await buyNow(buyer, k, v)).toEqual({ ok: false, error: "gone" });
  });

  it("another user's saved gift or AI idea is refused as not yours, with no check or lookup", async () => {
    const buyer = await newUser();
    const k = await katie(buyer);
    const other = await newUser();
    const theirs = await katie(other);
    const theirSaved = await savedGift(other, theirs);
    const theirIdea = await aiIdea(other, theirs);
    expect(await checkGift({ userId: buyer.id, personId: k.personId, source: saved(theirSaved) }, deps())).toEqual({ ok: false, error: "not_yours" });
    expect(await checkGift({ userId: buyer.id, personId: k.personId, source: idea(theirIdea) }, deps())).toEqual({ ok: false, error: "not_yours" });
    // Their own gift, for another of the buyer's people: not this person's.
    const k2 = await katie(buyer);
    const mine = await savedGift(buyer, k2);
    expect(await checkGift({ userId: buyer.id, personId: k.personId, source: saved(mine) }, deps())).toEqual({ ok: false, error: "not_yours" });
    expect(lookups()).toBe(0);
    expect(await checksOf(buyer.id)).toEqual([]);
  });

  // ─── price changes and the budget (reissue keeps the source) ─────────────

  it("a price rise above M writes nothing and offers the new figures on a fresh direct check", async () => {
    const buyer = await newUser();
    const k = await katie(buyer);
    const ideaId = await aiIdea(buyer, k);
    const v = await viewFor(buyer, k, idea(ideaId));
    zinc.catalog.set(`amazon:${ASIN}`, { priceCents: 4000 });
    const r = await buyNow(buyer, k, v);
    expect(r).toMatchObject({ ok: false, error: "price_changed" });
    if (r.ok || !r.view) throw new Error("no view");
    expect(await roundsOf(k.personId)).toEqual([]);
    expect(await check(r.view.checkId)).toMatchObject({ source: "idea", source_id: ideaId, list_item_id: null });
    expect(r.view.gift.source).toEqual({ kind: "idea", ideaId });
    expect(await buyNow(buyer, k, r.view)).toMatchObject({ ok: true });
  });

  it("over the budget needs Buy anyway: refused with a fresh view, then bought on its own cap (owner decision C)", async () => {
    const buyer = await newUser();
    const k = await katie(buyer, { budget: 500 });
    const id = await savedGift(buyer, k);
    const v = await viewFor(buyer, k, saved(id));
    expect(v.overBudgetCents).not.toBeNull();
    const r = await buyNow(buyer, k, v, { confirmed: false });
    expect(r).toMatchObject({ ok: false, error: "needs_confirmation" });
    if (r.ok || !r.view) throw new Error("no view");
    expect(await check(r.view.checkId)).toMatchObject({ source: "saved", source_id: id });
    expect(await roundsOf(k.personId)).toEqual([]);
    const bought = await buyNow(buyer, k, r.view, { confirmed: true });
    expect(bought).toMatchObject({ ok: true });
    if (!bought.ok) return;
    expect((await orders(bought.roundId))[0].max_charge_cents).toBeLessThanOrEqual(r.view.neverMoreThanCents);
  });

  // ─── a failed direct buy (AC-12) ──────────────────────────────────────────

  it("a failed direct buy (price_up): Check today's price, then Buy at $new, as the same gift", async () => {
    const buyer = await newUser();
    const k = await katie(buyer);
    const ideaId = await aiIdea(buyer, k);
    zinc.plan.set(`https://www.amazon.com/dp/${ASIN}`, [{ status: 400, code: "max_price_exceeded" }, "ok"]);
    const v = await viewFor(buyer, k, idea(ideaId));
    const result = await buyNow(buyer, k, v);
    if (!result.ok) throw new Error(result.error);
    const [failed] = await orders(result.roundId);
    expect(failed).toMatchObject({ status: "failed", failure_type: "price_up" });

    zinc.catalog.set(`amazon:${ASIN}`, { priceCents: 2600 });
    const quote = await quoteFailedOrder({ userId: buyer.id, roundId: result.roundId, orderId: failed.id }, deps());
    if (typeof quote === "string") throw new Error(`quote refused: ${quote}`);
    expect(quote.byCard).toBe(true);
    const max = await replacementMaxCents(deps(), { userId: buyer.id, roundId: result.roundId, failedOrderId: failed.id, totalCents: quote.newCents });
    if (max === null) throw new Error("no cap");
    const replaced = await replaceFailedOrder(
      { userId: buyer.id, roundId: result.roundId, failedOrderId: failed.id, ideaId: failed.idea_id, shownTotalCents: quote.newCents, shownMaxCents: max },
      deps(),
    );
    expect(replaced).toMatchObject({ ok: true });
    const again = (await orders(result.roundId)).filter((o) => o.id !== failed.id);
    expect(again).toEqual([expect.objectContaining({ idea_id: failed.idea_id, list_buy: true })]);
  });

  // ─── helpers that need the engine ─────────────────────────────────────────

  const sends = async (roundId: string) =>
    (await pg.query("select step from concierge.round_sends where round_id = $1 order by created_at, step", [roundId])).rows.map((r) => r.step as string);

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
});
