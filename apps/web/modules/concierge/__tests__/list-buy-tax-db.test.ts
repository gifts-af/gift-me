// The Buy sheet priced at where the gift ships, through Buy (checkGift) and Buy now (buyGift), on
// the real local database (E5), with only Zinc faked: a $50.00 gift with free shipping. Buy prices
// at the person's address (else the flat rate) and keeps the price on the check; Buy now prices at
// the destination it ships to and checks the "never more than" the page shows against the check's.
import { randomUUID } from "node:crypto";
import { createClient } from "@supabase/supabase-js";
import { Client } from "pg";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi, type MockInstance } from "vitest";
import { addDays, parseDate, type Database } from "@gifts-af/core";
import { LOCAL_DB, localStack } from "../../../test/local-db";
import type { ShipTo } from "../purchase/approve";
import type { Cost } from "../costs/record";
import { buyGift, checkGift, quoteGift, type GiftSource, type ListBuyDeps, type ListBuyView } from "../purchase/list-buy";
import { connectKey } from "../zinc/orders";
import { FakeZinc } from "./fake-zinc";

vi.mock("server-only", () => ({}));

const stack = await localStack({ api: true });
const APP_KEY = `zn_test_app_${randomUUID()}`;
const SWITCHES = ["list_buy_enabled", "direct_buy_enabled", "zinc_ordering_enabled", "connect_enabled", "tax_by_address_enabled"];
const ASIN = "B0TAXPRICE";
const SAVED_ASIN = "B0TAXSAVED";
const PASSWORD = "local-only-password";

type Addr = { city: string; state: string; zip: string };
const TEXAS: Addr = { city: "Austin", state: "TX", zip: "78702" };
const typed = (a: Addr) => ({ firstName: "Rowan", lastName: "Quill", line1: "7 Juniper Ave", line2: null, ...a });
const NEW_YORK = typed({ city: "Albany", state: "NY", zip: "12207" });
const OREGON = typed({ city: "Portland", state: "OR", zip: "97205" });
const LOUISIANA = typed({ city: "Baton Rouge", state: "LA", zip: "70802" });

describe.skipIf(!stack)("the Buy sheet priced at where it ships (real local database, fake Zinc)", () => {
  const s = stack?.supabase;
  const admin = s ? createClient<Database>(s.url, s.serviceRoleKey, { auth: { persistSession: false, autoRefreshToken: false } }) : null;
  let pg: Client;
  const users: string[] = [];
  let zinc: FakeZinc;
  let was: { key: string; value: string }[];
  let log: MockInstance<typeof console.log>;
  let today: string;
  const costs: Cost[] = [];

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
    zinc.catalog.set(`amazon:${ASIN}`, { priceCents: 5000 });
    zinc.catalog.set(`amazon:${SAVED_ASIN}`, { priceCents: 5000 });
    log = vi.spyOn(console, "log").mockImplementation(() => {});
    costs.length = 0;
  });
  afterEach(() => {
    log.mockRestore();
  });

  const events = (name: string) => log.mock.calls.map((c) => JSON.parse(String(c[0])) as Record<string, unknown>).filter((e) => e.event === name);

  const db = () => createClient<Database>(s!.url, s!.serviceRoleKey, { auth: { persistSession: false } });
  const deps = (): ListBuyDeps => {
    const http = { base: "https://zinc.test", timeoutMs: 1000, fetch: zinc.fetch };
    return {
      db: db(),
      http,
      env: "test",
      now: new Date(),
      settings: { marginPct: 10 },
      advanceRound: async () => "advanced",
      sleep: async () => {},
      clock: () => 0,
      connectKey: connectKey(APP_KEY),
      lookup: { http, key: APP_KEY },
      recordCost: async (c) => void costs.push(c),
    };
  };

  // ─── fixtures ─────────────────────────────────────────────────────────────

  type User = { id: string };
  async function newUser(o: { card?: boolean } = {}): Promise<User> {
    const email = `list-buy-tax-${randomUUID()}@example.test`;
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
    return { id: data.user.id };
  }

  /** Jordan, the buyer's person, with an address only when given, a birthday 30 days out, and their list linked. */
  async function jordan(buyer: User, o: { address?: Addr; budget?: number; walmartId?: string } = {}) {
    const owner = await newUser({ card: false });
    const list = await pg.query("insert into lists.lists (owner_id, title) values ($1, 'Jordan''s list') returning id, share_token", [owner.id]);
    const item = await pg.query(
      "insert into lists.list_items (list_id, position, name, price_cents, product_url, asin) values ($1, 0, 'A lamp', 5000, $2, $3) returning id",
      [list.rows[0].id, o.walmartId ? `https://www.walmart.com/ip/${o.walmartId}` : `https://www.amazon.com/dp/${ASIN}`, o.walmartId ? null : ASIN],
    );
    const a = o.address;
    const person = a
      ? await pg.query(
          `insert into public.people (user_id, name, relationship, recipient_first_name, recipient_last_name, address_line1, city, state, zip, country)
           values ($1, 'Jordan', 'friend', 'Jordan', 'Allen', '12 Oak St', $2, $3, $4, 'US') returning id`,
          [buyer.id, a.city, a.state, a.zip],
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
    await pg.query("insert into concierge.occasions (user_id, person_id, kind, month, day) values ($1, $2, 'birthday', $3, $4)", [buyer.id, personId, d.month, d.day]);
    if (o.budget !== undefined) {
      await pg.query("insert into concierge.budgets (user_id, person_id, occasion_kind, amount_cents) values ($1, $2, 'birthday', $3)", [buyer.id, personId, o.budget]);
    }
    return { personId, owner, itemId: item.rows[0].id as string };
  }
  type Person = Awaited<ReturnType<typeof jordan>>;

  /** A saved gift for the person, saved as the signed-in buyer (the save trigger checks auth.uid()). */
  async function savedGift(buyer: User, j: Person): Promise<GiftSource> {
    await pg.query("begin");
    await pg.query("select set_config('request.jwt.claims', $1, true)", [JSON.stringify({ sub: buyer.id, role: "authenticated" })]);
    const r = await pg.query("insert into concierge.saved_gifts (user_id, person_id, name, product_url) values ($1, $2, 'A saved lamp', $3) returning id", [
      buyer.id,
      j.personId,
      `https://www.amazon.com/dp/${SAVED_ASIN}`,
    ]);
    await pg.query("commit");
    return { kind: "saved", savedGiftId: r.rows[0].id as string };
  }

  /** The list buy and the direct buy (a saved gift) of the same $50 lamp, for one person. */
  const bothSources = async (buyer: User, j: Person): Promise<[string, GiftSource][]> => [
    ["list", { kind: "list", listItemId: j.itemId }],
    ["direct", await savedGift(buyer, j)],
  ];

  async function viewFor(buyer: User, j: Person, source: GiftSource): Promise<ListBuyView> {
    const v = await checkGift({ userId: buyer.id, personId: j.personId, source }, deps());
    if (!("checkId" in v)) throw new Error(`Buy refused: ${JSON.stringify(v)}`);
    return v;
  }
  const buyNow = (buyer: User, j: Person, v: ListBuyView, shipTo: ShipTo, o: { shownMaxCents?: number; confirmed?: boolean } = {}) =>
    buyGift(
      {
        userId: buyer.id,
        personId: j.personId,
        source: v.gift.source,
        occasionId: v.occasionId,
        checkId: v.checkId,
        overBudgetConfirmed: o.confirmed ?? true,
        shipTo,
        giftMessage: null,
        // What the page shows; the sheet always sends it.
        shownMaxCents: o.shownMaxCents ?? v.neverMoreThanCents,
      },
      deps(),
    );

  /** The "never more than" Buy shows for the lamp at a place: Buy for a person whose own address is there. */
  async function mAt(buyer: User, a: Addr): Promise<number> {
    const p = await jordan(buyer, { address: a });
    return (await viewFor(buyer, p, { kind: "list", listItemId: p.itemId })).neverMoreThanCents;
  }
  /** What the quote does to the check: re-save its M for another ship-to. */
  const reshow = (buyer: User, v: ListBuyView, m: number) => {
    const src = v.gift.source;
    const id = src.kind === "list" ? src.listItemId : src.kind === "idea" ? src.ideaId : src.savedGiftId;
    return pg.query("select concierge.reshow_list_buy_check($1, $2, $3, $4, $5)", [buyer.id, v.checkId, src.kind, id, m]);
  };

  const checkPrice = async (checkId: string) =>
    (await pg.query("select price_cents, shipping_cents, shown_max_cents from concierge.list_buy_checks where id = $1", [checkId])).rows[0];
  const bought = async (roundId: string) =>
    (
      await pg.query(
        "select o.max_charge_cents, i.est_tax_cents from concierge.orders o join concierge.gift_ideas i on i.id = o.idea_id where o.round_id = $1 and o.list_buy",
        [roundId],
      )
    ).rows;
  const ordersFor = async (personId: string) =>
    (await pg.query("select o.id from concierge.orders o join concierge.gift_rounds r on r.id = o.round_id where r.person_id = $1", [personId])).rows;

  // ─── Buy ──────────────────────────────────────────────────────────────────

  it("Buy prices at the person's address, else flat (AC-12, AC-12b, AC-16)", async () => {
    const buyer = await newUser();
    const texas = await jordan(buyer, { address: TEXAS });
    const none = await jordan(buyer);
    for (const [kind, source] of await bothSources(buyer, texas)) {
      const v = await viewFor(buyer, texas, source);
      expect(v.quote, kind).toMatchObject({ priceCents: 5000, shippingCents: 0, taxCents: 460, goodsCents: 5460, totalCents: 5804 });
      expect(await checkPrice(v.checkId), kind).toEqual({ price_cents: 5000, shipping_cents: 0, shown_max_cents: v.neverMoreThanCents });
    }
    for (const [kind, source] of await bothSources(buyer, none)) {
      const v = await viewFor(buyer, none, source);
      expect(v.quote, kind).toMatchObject({ taxCents: 400, goodsCents: 5400, totalCents: 5742 });
      expect(await checkPrice(v.checkId), kind).toMatchObject({ price_cents: 5000, shipping_cents: 0 });
    }
  });

  it("a cheap Walmart list gift quoted free counts Walmart's shipping estimate in its price and its check (T125)", async () => {
    const estimate = Number((await pg.query("select value from concierge.app_settings where key = 'walmart_shipping_estimate_cents'")).rows[0].value);
    expect(estimate).toBeGreaterThan(0);
    const buyer = await newUser();
    zinc.catalog.set("walmart:19692318490", { priceCents: 1549 });
    const p = await jordan(buyer, { address: TEXAS, walmartId: "19692318490" });
    const v = await viewFor(buyer, p, { kind: "list", listItemId: p.itemId });
    expect(v.quote).toMatchObject({ priceCents: 1549, shippingCents: estimate });
    expect(await checkPrice(v.checkId)).toMatchObject({ price_cents: 1549, shipping_cents: estimate });
  });

  // ─── Buy now ──────────────────────────────────────────────────────────────

  it("Buy now to a typed New York address prices there and orders (AC-14, AC-16)", async () => {
    const buyer = await newUser();
    const newYorkM = await mAt(buyer, NEW_YORK);
    for (const kind of ["list", "direct"]) {
      const j = await jordan(buyer);
      const [, source] = (await bothSources(buyer, j)).find(([k]) => k === kind)!;
      const v = await viewFor(buyer, j, source);
      // The page quoted New York, which re-saved the check's M.
      await reshow(buyer, v, newYorkM);
      const result = await buyNow(buyer, j, v, { kind: "recipient", address: NEW_YORK }, { shownMaxCents: newYorkM });
      expect(result, kind).toMatchObject({ ok: true, outcome: { status: "ordered" } });
      if (!result.ok) continue;
      expect(await bought(result.roundId), kind).toEqual([{ max_charge_cents: newYorkM, est_tax_cents: 477 }]);
    }
  });

  it("a rate raised after the quote is price_changed with fresh figures (AC-14b)", async () => {
    const buyer = await newUser();
    const newYorkM = await mAt(buyer, NEW_YORK);
    const j = await jordan(buyer);
    const v = await viewFor(buyer, j, { kind: "list", listItemId: j.itemId });
    await reshow(buyer, v, newYorkM);
    const rate = (await pg.query("select combined_rate_bps from concierge.sales_tax_rates where state_code = 'NY'")).rows[0].combined_rate_bps;
    // A rise inside the price margin still buys under the M shown (T104), so this one is past it:
    // the table's highest rate, 20.00%, plus the buffer.
    await pg.query("update concierge.sales_tax_rates set combined_rate_bps = 2000 where state_code = 'NY'");
    try {
      const result = await buyNow(buyer, j, v, { kind: "recipient", address: NEW_YORK }, { shownMaxCents: newYorkM });
      expect(result).toMatchObject({ ok: false, error: "price_changed", view: { quote: { taxCents: 1050 } } });
      if (result.ok || !result.view) return;
      expect(result.view.checkId).not.toBe(v.checkId);
      expect(await ordersFor(j.personId)).toEqual([]);
      // Buy now again on the fresh view buys at the new figure.
      const again = await buyNow(buyer, j, result.view, { kind: "recipient", address: NEW_YORK }, { shownMaxCents: result.view.neverMoreThanCents });
      expect(again).toMatchObject({ ok: true });
      if (again.ok) expect(await bought(again.roundId)).toEqual([expect.objectContaining({ est_tax_cents: 1050 })]);
    } finally {
      await pg.query("update concierge.sales_tax_rates set combined_rate_bps = $1 where state_code = 'NY'", [rate]);
    }
  });

  it("a shown M that differs from the check's is refused before the check is used: no Zinc call, nothing counted; re-quoted, it buys (AC-14c)", async () => {
    const buyer = await newUser();
    const oregonM = await mAt(buyer, OREGON);
    const louisianaM = await mAt(buyer, LOUISIANA);
    for (const kind of ["list", "direct"]) {
      const j = await jordan(buyer);
      const [, source] = (await bothSources(buyer, j)).find(([k]) => k === kind)!;
      const v = await viewFor(buyer, j, source);
      // Two quotes whose answers landed in reverse order: the check holds Louisiana's, the page shows Oregon's.
      await reshow(buyer, v, oregonM);
      await reshow(buyer, v, louisianaM);
      const calls = zinc.requests.length;
      const result = await buyNow(buyer, j, v, { kind: "recipient", address: OREGON }, { shownMaxCents: oregonM });
      expect(result, kind).toEqual({ ok: false, error: "shown_changed" });
      expect(zinc.requests.length, kind).toBe(calls);
      expect((await pg.query("select used_at from concierge.list_buy_checks where id = $1", [v.checkId])).rows[0].used_at, kind).toBeNull();
      expect(await ordersFor(j.personId), kind).toEqual([]);
      // The page quotes its ship-to again, which re-saves Oregon's, and Buy now buys.
      await reshow(buyer, v, oregonM);
      expect(await buyNow(buyer, j, v, { kind: "recipient", address: OREGON }, { shownMaxCents: oregonM }), kind).toMatchObject({ ok: true });
    }
  });

  it("over budget at the destination needs confirmation (AC-15)", async () => {
    const buyer = await newUser();
    const newYorkM = await mAt(buyer, NEW_YORK);
    // Flat ($57.42) fits; New York ($58.21) is over.
    const j = await jordan(buyer, { budget: 5800 });
    const v = await viewFor(buyer, j, { kind: "list", listItemId: j.itemId });
    expect(v.overBudgetCents).toBeNull();
    await reshow(buyer, v, newYorkM);
    const result = await buyNow(buyer, j, v, { kind: "recipient", address: NEW_YORK }, { shownMaxCents: newYorkM, confirmed: false });
    expect(result).toMatchObject({ ok: false, error: "needs_confirmation", view: { overBudgetCents: 21, quote: { totalCents: 5821 } } });
    expect(await ordersFor(j.personId)).toEqual([]);
  });

  it("78701 typed for a person or for me never learns the shared owner's rate (AC-17)", async () => {
    const buyer = await newUser();
    // ALL-214's fixture: a delivered order to list owner O's shared 78701 address, taxed 7.75%.
    const linked = await jordan(buyer);
    await pg.query(
      `insert into public.account_addresses (user_id, recipient_first_name, recipient_last_name, address_line1, city, state, zip, share_for_gifts)
       values ($1, 'Sam', 'Rivera', '44 Shared St', 'Austin', 'TX', '78701', true)`,
      [linked.owner.id],
    );
    await pg.query("update public.people set linked_user_id = $2 where id = $1", [linked.personId, linked.owner.id]);
    await deliveredOrder(buyer, linked.personId, linked.owner.id);
    const learned = (await pg.query("select rate_bps, source from concierge.tax_rate_bps($1, 'TX', '78701', $2)", [buyer.id, linked.owner.id])).rows[0];
    expect(learned).toEqual({ rate_bps: 775, source: "learned" });

    // Buy for the person linked to O: their shared address, at O's learned rate.
    expect((await viewFor(buyer, linked, { kind: "list", listItemId: linked.itemId })).quote.taxCents).toBe(388);

    // 78701 typed for a person with no address, or as My address: Texas plus the buffer.
    const austin = typed({ city: "Austin", state: "TX", zip: "78701" });
    const texasM = await mAt(buyer, TEXAS);
    for (const shipTo of [
      { kind: "recipient", address: austin },
      { kind: "buyer", address: austin },
    ] as ShipTo[]) {
      const j = await jordan(buyer);
      const v = await viewFor(buyer, j, { kind: "list", listItemId: j.itemId });
      await reshow(buyer, v, texasM);
      const result = await buyNow(buyer, j, v, shipTo, { shownMaxCents: texasM });
      expect(result, shipTo.kind).toMatchObject({ ok: true });
      if (result.ok) expect(await bought(result.roundId), shipTo.kind).toEqual([{ max_charge_cents: texasM, est_tax_cents: 460 }]);
    }
  });

  it("with tax_by_address_enabled 0 everything is flat (AC-19)", async () => {
    await pg.query("update concierge.app_settings set value = '0'::jsonb where key = 'tax_by_address_enabled'");
    const buyer = await newUser();
    const texas = await jordan(buyer, { address: TEXAS });
    const v = await viewFor(buyer, texas, { kind: "list", listItemId: texas.itemId });
    expect(v.quote).toMatchObject({ taxCents: 400, totalCents: 5742 });
    const j = await jordan(buyer);
    const w = await viewFor(buyer, j, { kind: "list", listItemId: j.itemId });
    const result = await buyNow(buyer, j, w, { kind: "recipient", address: NEW_YORK }, { shownMaxCents: w.neverMoreThanCents });
    expect(result).toMatchObject({ ok: true });
    if (result.ok) expect(await bought(result.roundId)).toEqual([expect.objectContaining({ est_tax_cents: 400 })]);
  });

  it("list_buy.checked carries tax_source and ids only (AC-20)", async () => {
    const buyer = await newUser();
    const texas = await jordan(buyer, { address: TEXAS });
    const none = await jordan(buyer);
    await viewFor(buyer, texas, { kind: "list", listItemId: texas.itemId });
    await viewFor(buyer, none, { kind: "list", listItemId: none.itemId });
    const checked = events("list_buy.checked");
    expect(checked.map((e) => [e.person_id, e.tax_source])).toEqual([
      [texas.personId, "state"],
      [none.personId, "flat"],
    ]);
    const written = JSON.stringify(checked);
    for (const text of ["Austin", "78702", "Oak St", "Jordan"]) expect(written).not.toContain(text);
  });

  // ─── the quote ────────────────────────────────────────────────────────────

  const quote = (buyer: User, j: Person, v: ListBuyView, shipTo: ShipTo, o: { checkId?: string; source?: GiftSource } = {}) =>
    quoteGift({ userId: buyer.id, personId: j.personId, source: o.source ?? v.gift.source, checkId: o.checkId ?? v.checkId, shipTo }, deps());
  const shownMax = async (checkId: string) => (await checkPrice(checkId)).shown_max_cents as number;

  it("quoteGift re-prices the check at a typed New York address and re-saves its never more than (AC-13, AC-16)", async () => {
    const buyer = await newUser();
    const newYorkM = await mAt(buyer, NEW_YORK);
    for (const kind of ["list", "direct"]) {
      const j = await jordan(buyer);
      const [, source] = (await bothSources(buyer, j)).find(([k]) => k === kind)!;
      const v = await viewFor(buyer, j, source);
      const lookups = zinc.requests.length;
      costs.length = 0;
      const q = await quote(buyer, j, v, { kind: "recipient", address: NEW_YORK });
      expect(q, kind).toMatchObject({ ok: true, quote: { priceCents: 5000, shippingCents: 0, taxCents: 477, goodsCents: 5477, totalCents: 5821 }, neverMoreThanCents: newYorkM, taxSource: "state" });
      if (!q.ok) continue;
      expect(q.quote.feeCents, kind).toBe(5821 - 5477);
      expect(await shownMax(v.checkId), kind).toBe(q.neverMoreThanCents);
      // Priced from the check's saved price: no Zinc call, no cost.
      expect(zinc.requests.length, kind).toBe(lookups);
      expect(costs, kind).toEqual([]);
    }
  });

  it("My address and back quote each (AC-13b), and Oregon is untaxed (AC-13c)", async () => {
    const buyer = await newUser();
    const j = await jordan(buyer);
    const v = await viewFor(buyer, j, { kind: "list", listItemId: j.itemId });
    expect(await quote(buyer, j, v, { kind: "buyer", address: typed(TEXAS) })).toMatchObject({ ok: true, quote: { goodsCents: 5460, totalCents: 5804 } });
    expect(await quote(buyer, j, v, { kind: "recipient", address: NEW_YORK })).toMatchObject({ ok: true, quote: { goodsCents: 5477, totalCents: 5821 } });
    expect(await quote(buyer, j, v, { kind: "recipient", address: OREGON })).toMatchObject({ ok: true, quote: { taxCents: 0, goodsCents: 5000, totalCents: 5330 } });
  });

  it("a quote, then Buy now at its never more than, orders with no price_changed (AC-13, AC-14)", async () => {
    const buyer = await newUser();
    const j = await jordan(buyer);
    const v = await viewFor(buyer, j, { kind: "list", listItemId: j.itemId });
    const q = await quote(buyer, j, v, { kind: "recipient", address: NEW_YORK });
    if (!q.ok) throw new Error(`quote refused: ${q.error}`);
    const result = await buyNow(buyer, j, v, { kind: "recipient", address: NEW_YORK }, { shownMaxCents: q.neverMoreThanCents });
    expect(result).toMatchObject({ ok: true, outcome: { status: "ordered" } });
    if (result.ok) expect(await bought(result.roundId)).toEqual([{ max_charge_cents: q.neverMoreThanCents, est_tax_cents: 477 }]);
  });

  it("78701 quotes at 920 for a typed person or me (AC-17)", async () => {
    const buyer = await newUser();
    const linked = await jordan(buyer);
    await pg.query(
      `insert into public.account_addresses (user_id, recipient_first_name, recipient_last_name, address_line1, city, state, zip, share_for_gifts)
       values ($1, 'Sam', 'Rivera', '44 Shared St', 'Austin', 'TX', '78701', true)`,
      [linked.owner.id],
    );
    await pg.query("update public.people set linked_user_id = $2 where id = $1", [linked.personId, linked.owner.id]);
    await deliveredOrder(buyer, linked.personId, linked.owner.id);
    const austin = typed({ city: "Austin", state: "TX", zip: "78701" });
    for (const shipTo of [
      { kind: "recipient", address: austin },
      { kind: "buyer", address: austin },
    ] as ShipTo[]) {
      const j = await jordan(buyer);
      const v = await viewFor(buyer, j, { kind: "list", listItemId: j.itemId });
      expect(await quote(buyer, j, v, shipTo), shipTo.kind).toMatchObject({ ok: true, quote: { taxCents: 460 }, taxSource: "state" });
    }
    // The person linked to O quotes at O's address, at the rate learned for it.
    const w = await viewFor(buyer, linked, { kind: "list", listItemId: linked.itemId });
    expect(await quote(buyer, linked, w, { kind: "recipient" })).toMatchObject({ ok: true, quote: { taxCents: 388 }, taxSource: "learned" });
  });

  it("quoteGift refuses foreign, used, expired and other-gift checks, other people and bad addresses (AC-18)", async () => {
    const buyer = await newUser();
    const other = await newUser();
    const j = await jordan(buyer);
    const v = await viewFor(buyer, j, { kind: "list", listItemId: j.itemId });
    const ny = { kind: "recipient", address: NEW_YORK } as const;
    const m = await shownMax(v.checkId);

    // Another buyer's check, for their own Jordan's gift.
    const theirs = await jordan(other);
    const t = await viewFor(other, theirs, { kind: "list", listItemId: theirs.itemId });
    expect(await quote(buyer, j, v, ny, { checkId: t.checkId })).toMatchObject({ ok: false, error: "check" });
    // A check for another gift of this buyer's.
    const second = await jordan(buyer);
    const s2 = await viewFor(buyer, second, { kind: "list", listItemId: second.itemId });
    expect(await quote(buyer, j, v, ny, { checkId: s2.checkId })).toMatchObject({ ok: false, error: "check" });
    // A direct check sent as the list gift's.
    const saved = await viewFor(buyer, j, await savedGift(buyer, j));
    expect(await quote(buyer, j, v, ny, { checkId: saved.checkId })).toMatchObject({ ok: false, error: "check" });
    // Another buyer's person.
    expect(await quoteGift({ userId: buyer.id, personId: theirs.personId, source: v.gift.source, checkId: v.checkId, shipTo: ny }, deps())).toMatchObject({
      ok: false,
      error: "not_yours",
    });
    // A forged address that isn't one.
    expect(await quote(buyer, j, v, { kind: "recipient", address: { ...NEW_YORK, zip: "nope" } })).toMatchObject({ ok: false, error: "no_address" });
    // No address anywhere, nothing typed.
    expect(await quote(buyer, j, v, { kind: "recipient" })).toMatchObject({ ok: false, error: "no_address" });
    // An expired check.
    await pg.query("update concierge.list_buy_checks set created_at = now() - interval '1 day' where id = $1", [v.checkId]);
    expect(await quote(buyer, j, v, ny)).toMatchObject({ ok: false, error: "check" });
    expect(await shownMax(v.checkId)).toBe(m);
    expect(await shownMax(t.checkId)).toBe(t.neverMoreThanCents);
    expect(await shownMax(s2.checkId)).toBe(s2.neverMoreThanCents);
    expect(await shownMax(saved.checkId)).toBe(saved.neverMoreThanCents);

    // A used check.
    const u = await viewFor(buyer, second, { kind: "list", listItemId: second.itemId });
    const bought1 = await buyNow(buyer, second, u, { kind: "buyer", address: typed(TEXAS) }, { shownMaxCents: u.neverMoreThanCents });
    expect(bought1).toMatchObject({ ok: true });
    expect(await quote(buyer, second, u, ny)).toMatchObject({ ok: false, error: "check" });
  });

  it("a typed address for a person whose list owner shares one is address_changed", async () => {
    const buyer = await newUser();
    const j = await jordan(buyer);
    const v = await viewFor(buyer, j, { kind: "list", listItemId: j.itemId });
    const m = await shownMax(v.checkId);
    await pg.query(
      `insert into public.account_addresses (user_id, recipient_first_name, recipient_last_name, address_line1, city, state, zip, share_for_gifts)
       values ($1, 'Sam', 'Rivera', '44 Shared St', 'Austin', 'TX', '78701', true)`,
      [j.owner.id],
    );
    await pg.query("update public.people set linked_user_id = $2 where id = $1", [j.personId, j.owner.id]);
    expect(await quote(buyer, j, v, { kind: "recipient", address: NEW_YORK })).toMatchObject({ ok: false, error: "address_changed" });
    expect(await shownMax(v.checkId)).toBe(m);
  });

  it("a quote after a fresh view uses the new check", async () => {
    const buyer = await newUser();
    const j = await jordan(buyer);
    const v = await viewFor(buyer, j, { kind: "list", listItemId: j.itemId });
    // The store's price rose past the cap: price_changed with a fresh view on a new check.
    zinc.catalog.set(`amazon:${ASIN}`, { priceCents: 6000 });
    const refused = await buyNow(buyer, j, v, { kind: "recipient", address: NEW_YORK });
    expect(refused).toMatchObject({ ok: false, error: "price_changed" });
    if (refused.ok || !refused.view) throw new Error("no fresh view");
    expect(await quote(buyer, j, v, { kind: "recipient", address: NEW_YORK })).toMatchObject({ ok: false, error: "check" });
    expect(await quote(buyer, j, refused.view, { kind: "recipient", address: NEW_YORK })).toMatchObject({ ok: true, quote: { priceCents: 6000, taxCents: 572 } });
  });

  it("a cap past the re-show limit is a server error, not a price change", async () => {
    const buyer = await newUser();
    const j = await jordan(buyer);
    const v = await viewFor(buyer, j, { kind: "list", listItemId: j.itemId });
    const m = await shownMax(v.checkId);
    const was = (await pg.query("select value::text from concierge.app_settings where key = 'list_buy_reshow_max_increase_pct'")).rows[0].value;
    await pg.query("update concierge.app_settings set value = '0'::jsonb where key = 'list_buy_reshow_max_increase_pct'");
    try {
      await expect(quote(buyer, j, v, { kind: "recipient", address: NEW_YORK })).rejects.toThrow(/too_high/);
      expect(await shownMax(v.checkId)).toBe(m);
      expect(events("list_buy.reshow_failed")).toEqual([expect.objectContaining({ check_id: v.checkId, reason: "too_high", alert: true })]);
      expect(events("list_buy.quote_refused")).toEqual([]);
    } finally {
      await pg.query("update concierge.app_settings set value = $1::jsonb where key = 'list_buy_reshow_max_increase_pct'", [was]);
    }
  });

  it("list_buy.quoted carries tax_source and ids only (AC-20)", async () => {
    const buyer = await newUser();
    const j = await jordan(buyer);
    const v = await viewFor(buyer, j, { kind: "list", listItemId: j.itemId });
    const q = await quote(buyer, j, v, { kind: "recipient", address: NEW_YORK });
    if (!q.ok) throw new Error(`quote refused: ${q.error}`);
    expect(events("list_buy.quoted")).toEqual([
      {
        event: "list_buy.quoted",
        at: expect.any(String),
        user_id: buyer.id,
        person_id: j.personId,
        list_item_id: j.itemId,
        check_id: v.checkId,
        tax_source: "state",
        cents: q.neverMoreThanCents,
      },
    ]);
    const written = JSON.stringify(log.mock.calls);
    for (const text of ["Albany", "12207", "Juniper", "Rowan", "Quill", "Jordan"]) expect(written).not.toContain(text);
  });

  /** A delivered order to O's shared 78701 address: 310 tax on a 4000 subtotal (7.75%). */
  async function deliveredOrder(buyer: User, personId: string, ownerId: string) {
    const occasion = await pg.query("insert into concierge.occasions (user_id, person_id, kind) values ($1, $2, 'christmas') returning id", [buyer.id, personId]);
    const round = await pg.query(
      `insert into concierge.gift_rounds (user_id, person_id, occasion_id, occasion_year, occasion_date, ship_by_deadline, budget_cents, status, next_action_at)
       values ($1, $2, $3, 2030, current_date + 37, current_date + 30, 5000, 'ordered', now()) returning id`,
      [buyer.id, personId, occasion.rows[0].id],
    );
    const idea = await pg.query(
      `insert into concierge.gift_ideas (user_id, round_id, title, price_cents, est_total_cents, rank, source, status)
       values ($1, $2, 'Mug', 4000, 4310, 1, 'generated', 'selected') returning id`,
      [buyer.id, round.rows[0].id],
    );
    const order = await pg.query(
      `insert into concierge.orders (user_id, round_id, idea_id, funding_mode, max_price_cents, fee_cents, status, subtotal_cents, tax_cents,
                                     ship_to, ship_city, ship_state, address_source, address_owner_id,
                                     margin_cents, zinc_fee_cents, card_fee_bps, card_fee_fixed_cents, max_charge_cents, payment_method_id)
       values ($1, $2, $3, 'connect', 4500, 300, 'delivered', 4000, 310, 'recipient', 'Austin', 'TX', 'shared', $4, 100, 100, 290, 30, 4900, 'pm_unused') returning id`,
      [buyer.id, round.rows[0].id, idea.rows[0].id, ownerId],
    );
    await pg.query(
      `insert into concierge.order_addresses (order_id, user_id, recipient_first_name, recipient_last_name, address_line1, city, state, zip, country)
       values ($1, $2, 'Sam', 'Rivera', '44 Shared St', 'Austin', 'TX', '78701', 'US')`,
      [order.rows[0].id, buyer.id],
    );
  }
});
