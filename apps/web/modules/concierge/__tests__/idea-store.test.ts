// The Supabase IdeaStore and onDemandIdeas (ALL-27 Task 6) on the real local database (E5):
// the service-role client for the store, and a signed-in user's client for what the screen
// reads, so RLS is the real thing. Skipped when the local stack isn't running.
import { randomUUID } from "node:crypto";
import { createClient } from "@supabase/supabase-js";
import { Client } from "pg";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { chargeCents, type Database } from "@gifts-af/core";
import { AI_MODELS } from "@/lib/ai/models";
import { LOCAL_DB, localStack } from "../../../test/local-db";
import type { SavedIdea } from "../ideas/store";

vi.mock("server-only", () => ({}));
const { onDemandIdeas } = await import("../ideas/read");
const { createSupabaseIdeaStore, listGiftCandidates } = await import("../ideas/store");
const { runIdeas } = await import("../ideas/run");
const { costRecorder } = await import("../costs/record");
const { readPayer } = await import("../purchase/payer");

const stack = await localStack({ api: true });
const dbUp = stack !== null;
/** The run's day in these tests; an earlier on-demand idea with an arrive-by before it is gone (T120). */
const TODAY = new Date().toISOString().slice(0, 10);
const daysFromToday = (n: number) => new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10);

const idea = (o: Partial<SavedIdea> = {}): SavedIdea => ({
  title: "Acme fly rod",
  retailer: "amazon",
  productUrl: "https://www.amazon.com/dp/B0ROD",
  retailerProductId: "B0ROD",
  offerId: "offer-1",
  sellerName: "Amazon",
  firstParty: true,
  priceCents: 2000,
  estShippingCents: 500,
  estTaxCents: 160,
  // The goods alone, as runIdeas saves it (no order fee since planning 72).
  estTotalCents: 2660,
  handlingDaysMax: 1,
  deliveryDaysMin: 2,
  deliveryDaysMax: 4,
  arriveBy: "2026-11-22",
  reason: "He fishes every weekend",
  overBudget: false,
  rank: 1,
  imageUrl: null,
  source: "generated",
  listItemId: null,
  ...o,
});

describe.skipIf(!dbUp)("createSupabaseIdeaStore", () => {
  const s = stack?.supabase;
  const admin = s
    ? createClient<Database>(s.url, s.serviceRoleKey, { auth: { persistSession: false, autoRefreshToken: false } })
    : null;
  const store = () => createSupabaseIdeaStore(admin!);
  /** What `goods` costs a buyer by card at today's fee settings. */
  const chargeToday = async (goods: number) => chargeCents(goods, (await readPayer({ db: admin!, now: new Date() })).fees);
  const password = "local-only-password";
  let pg: Client;
  const users: string[] = [];

  async function newUser(displayName: string): Promise<{ id: string; email: string }> {
    const email = `idea-store-${randomUUID()}@example.test`;
    const { data, error } = await admin!.auth.admin.createUser({
      email,
      password,
      email_confirm: true,
      user_metadata: { display_name: displayName },
    });
    if (error) throw error;
    users.push(data.user.id);
    await pg.query("insert into concierge.accounts (user_id, paid_features, over_budget_pct) values ($1, true, 20)", [
      data.user.id,
    ]);
    return { id: data.user.id, email };
  }

  async function newPerson(userId: string, name: string): Promise<string> {
    return (
      await pg.query("insert into public.people (user_id, name, relationship) values ($1, $2, 'father') returning id", [
        userId,
        name,
      ])
    ).rows[0].id as string;
  }

  async function addFact(userId: string, personId: string, value: string, active = true) {
    await pg.query(
      `insert into concierge.profile_facts (user_id, person_id, category, value, source, active)
       values ($1, $2, 'interest', $3, 'question', $4)`,
      [userId, personId, value, active],
    );
  }

  async function signedIn(email: string) {
    const db = createClient<Database>(s!.url, s!.publishableKey, { auth: { persistSession: false, autoRefreshToken: false } });
    const r = await db.auth.signInWithPassword({ email, password });
    if (r.error) throw r.error;
    return db;
  }

  beforeAll(async () => {
    pg = new Client({ connectionString: LOCAL_DB });
    await pg.connect();
  });
  afterAll(async () => {
    // Before the users: deleting them clears the costs' links to their runs.
    await pg.query(
      "delete from concierge.cost_events where idea_run_id in (select id from concierge.idea_runs where user_id = any($1::uuid[]))",
      [users],
    );
    for (const id of users) await admin!.auth.admin.deleteUser(id);
    await pg.end();
  });

  it("settings reads every value it needs", async () => {
    const got = await store().settings();
    expect(typeof got.enabled).toBe("boolean");
    expect(got.walmartFallback).toBe(true);
    for (const [key, value] of Object.entries(got)) {
      if (key === "enabled" || key === "walmartFallback" || key === "schedule") continue;
      expect(Number.isInteger(value), key).toBe(true);
    }
    expect(Number.isInteger(got.schedule.safetyBufferDays)).toBe(true);
    expect(got).toMatchObject({ amazonFreeShippingFromCents: 3500, amazonShippingCents: 699 });
    // T125's defaults.
    expect(got).toMatchObject({ walmartFreeShippingFromCents: 3500, walmartShippingCents: 699, pagePhotoTimeoutMs: 5000 });
    expect(got.pageMaxBytes).toBeGreaterThan(0);
  });

  it("inputs reads only active facts of a live person", async () => {
    const buyer = await newUser("Jim Burger");
    const person = await newPerson(buyer.id, "Bob Smith");
    await addFact(buyer.id, person, "Loves fishing");
    await addFact(buyer.id, person, "Turned off", false);

    const got = await store().inputs({ userId: buyer.id, personId: person, roundId: null, today: TODAY });
    expect(got?.facts.map((f) => f.value)).toEqual(["Loves fishing"]);
    expect(got?.relationship).toBe("father");
    expect(got?.overBudgetPct).toBe(20);
    // Every buyer pays by card: today's fees, so the budget counts the GiftsAF fee.
    const fees = (await pg.query(
      `select (select value::int from concierge.app_settings where key = 'fee_part_ai_cents') + (select value::int from concierge.app_settings where key = 'fee_part_running_cents') as margin,
              (select value::int from concierge.app_settings where key = 'zinc_fee_cents') as zinc,
              (select value::int from concierge.app_settings where key = 'card_fee_bps') as bps,
              (select value::int from concierge.app_settings where key = 'card_fee_fixed_cents') as fixed`,
    )).rows[0];
    expect(got?.cardFees).toEqual({
      marginCents: fees.margin,
      zincFeeCents: fees.zinc,
      cardFeeBps: fees.bps,
      cardFeeFixedCents: fees.fixed,
    });
    expect(got?.names).toEqual(["Burger", "Smith", "Bob", "Jim"]);

    // Another buyer's person, and a deleted one, aren't there at all.
    const other = await newUser("Someone Else");
    expect(await store().inputs({ userId: other.id, personId: person, roundId: null, today: TODAY })).toBeNull();
    await pg.query("update public.people set deleted_at = now() where id = $1", [person]);
    expect(await store().inputs({ userId: buyer.id, personId: person, roundId: null, today: TODAY })).toBeNull();
  });

  it("inputs uses the base budget when the occasion has none", async () => {
    const buyer = await newUser("Jim");
    const person = await newPerson(buyer.id, "Dad");
    await pg.query(
      "insert into concierge.occasions (user_id, person_id, kind, month, day) values ($1, $2, 'birthday', 12, 20)",
      [buyer.id, person],
    );
    await pg.query("insert into concierge.occasions (user_id, person_id, kind, enabled) values ($1, $2, 'christmas', false)", [
      buyer.id,
      person,
    ]);
    await pg.query("insert into concierge.budgets (user_id, person_id, occasion_kind, amount_cents) values ($1, $2, 'any', 4000)", [
      buyer.id,
      person,
    ]);
    await pg.query(
      "insert into concierge.budget_defaults (user_id, relationship, base_amount_cents) values ($1, 'father', 2500)",
      [buyer.id],
    );

    const got = await store().inputs({ userId: buyer.id, personId: person, roundId: null, today: TODAY });
    expect(got?.occasions).toEqual([{ rule: { kind: "birthday", month: 12, day: 20 }, ownBudgetCents: null }]);
    expect(got?.baseBudgetCents).toBe(4000);
    expect(got?.defaultBudgetCents).toBe(2500);
    expect(got?.round).toBeNull();
  });

  it("save keeps each idea's goods (price, shipping and tax, no fee) apart from its total", async () => {
    const buyer = await newUser("Jim");
    const person = await newPerson(buyer.id, "Dad");
    const started = await store().start({ userId: buyer.id, personId: person, roundId: null }, new Date());
    if (!("runId" in started)) throw new Error(`refused: ${started.refused}`);
    // A total that isn't the goods: the goods come from the parts, not the total.
    await store().save(started.runId, [idea({ estTotalCents: 2900 })]);
    const row = (await pg.query("select est_total_cents, goods_cents from concierge.gift_ideas where person_id = $1", [person])).rows[0];
    expect(row).toEqual({ est_total_cents: 2900, goods_cents: 2660 });
  });

  it("start, progress and save round-trip a run", async () => {
    const buyer = await newUser("Jim");
    const person = await newPerson(buyer.id, "Dad");
    const req = { userId: buyer.id, personId: person, roundId: null };

    const started = await store().start(req, new Date());
    if (!("runId" in started)) throw new Error(`refused: ${started.refused}`);
    expect(await store().start(req, new Date())).toEqual({ refused: "busy" });

    await store().progress(started.runId, "brainstormed", 14);
    let run = (await pg.query("select stage, cost_cents, finished_at from concierge.idea_runs where id = $1", [started.runId])).rows[0];
    expect(run).toMatchObject({ stage: "brainstormed", cost_cents: 14, finished_at: null });

    const count = await store().save(started.runId, [
      idea(),
      idea({ title: "Tackle box", retailerProductId: "B0BOX", productUrl: "https://www.amazon.com/dp/B0BOX", overBudget: true, arriveBy: null, rank: 2 }),
    ]);
    expect(count).toBe(2);
    await store().finish(started.runId, "saved", 41);

    const rows = (
      await pg.query(
        `select title, retailer, product_url, retailer_product_id, offer_id, seller_name, first_party, price_cents,
                est_shipping_cents, est_tax_cents, est_total_cents, handling_days_max, delivery_days_min,
                delivery_days_max, arrive_by::text, reason, over_budget, rank, person_id, round_id, source, status
           from concierge.gift_ideas where person_id = $1 order by rank`,
        [person],
      )
    ).rows;
    expect(rows[0]).toEqual({
      title: "Acme fly rod",
      retailer: "amazon",
      product_url: "https://www.amazon.com/dp/B0ROD",
      retailer_product_id: "B0ROD",
      offer_id: "offer-1",
      seller_name: "Amazon",
      first_party: true,
      price_cents: 2000,
      est_shipping_cents: 500,
      est_tax_cents: 160,
      est_total_cents: 2660,
      handling_days_max: 1,
      delivery_days_min: 2,
      delivery_days_max: 4,
      arrive_by: "2026-11-22",
      reason: "He fishes every weekend",
      over_budget: false,
      rank: 1,
      person_id: person,
      round_id: null,
      source: "generated",
      status: "proposed",
    });
    expect(rows[1]).toMatchObject({ title: "Tackle box", over_budget: true, arrive_by: null, rank: 2 });

    run = (await pg.query("select outcome, cost_cents, finished_at from concierge.idea_runs where id = $1", [started.runId])).rows[0];
    expect(run.outcome).toBe("saved");
    expect(run.cost_cents).toBe(41);
    expect(run.finished_at).not.toBeNull();
  });

  it("finish saves outcome no_credit and round_idea_state still has runs left", async () => {
    const buyer = await newUser("Jim");
    const person = await newPerson(buyer.id, "Dad");
    await addFact(buyer.id, person, "Loves fishing");
    const occasion = (
      await pg.query("insert into concierge.occasions (user_id, person_id, kind) values ($1, $2, 'christmas') returning id", [buyer.id, person])
    ).rows[0].id;
    const roundId = (
      await pg.query(
        `insert into concierge.gift_rounds (user_id, person_id, occasion_id, occasion_year, occasion_date, ship_by_deadline, status, next_action_at)
         values ($1, $2, $3, 2030, current_date + 40, current_date + 30, 'generating', now()) returning id`,
        [buyer.id, person, occasion],
      )
    ).rows[0].id as string;
    const max = Number((await pg.query("select concierge.setting_int('idea_round_runs_max') as n")).rows[0].n);
    // Every counted run but the last is used, so one more counted run would spend them.
    for (let i = 0; i < max - 1; i++) {
      await pg.query(
        "insert into concierge.idea_runs (user_id, person_id, round_id, started_at, finished_at, outcome) values ($1, $2, $3, now() - interval '1 day', now() - interval '1 day', 'none')",
        [buyer.id, person, roundId],
      );
    }

    const started = await store().start({ userId: buyer.id, personId: person, roundId }, new Date());
    if (!("runId" in started)) throw new Error(`refused: ${started.refused}`);
    await store().finish(started.runId, "no_credit", 0);

    const run = (await pg.query("select outcome, finished_at from concierge.idea_runs where id = $1", [started.runId])).rows[0];
    expect(run.outcome).toBe("no_credit");
    expect(run.finished_at).not.toBeNull();
    const state = (await pg.query("select runs_left from concierge.round_idea_state($1)", [roundId])).rows[0];
    expect(state.runs_left).toBe(true);
  });

  it("excluded comes from excluded_products", async () => {
    const buyer = await newUser("Jim");
    const person = await newPerson(buyer.id, "Dad");
    await pg.query(
      `insert into concierge.gift_ideas (user_id, person_id, title, retailer_product_id, price_cents, est_total_cents, rank, status)
       values ($1, $2, 'Old kettle', 'B0REJ', 1000, 1000, 1, 'rejected'),
              ($1, $2, 'Still proposed', 'B0NEW', 1000, 1000, 2, 'proposed')`,
      [buyer.id, person],
    );
    const got = await store().inputs({ userId: buyer.id, personId: person, roundId: null, today: TODAY });
    expect(got?.excluded).toEqual(["B0REJ"]);
    // The on-demand idea still on offer isn't excluded, but the AI is told it was suggested (T119).
    expect(got?.avoidTitles).toEqual(["Old kettle", "Still proposed"]);
  });

  it("excluded covers another store's products too, keyed by store (walmart and walmart.com alike)", async () => {
    const buyer = await newUser("Jim");
    const person = await newPerson(buyer.id, "Dad");
    await pg.query(
      `insert into concierge.gift_ideas (user_id, person_id, title, retailer, retailer_product_id, price_cents, est_total_cents, rank, status)
       values ($1, $2, 'Old kettle', 'Amazon', 'B0REJ', 1000, 1000, 1, 'rejected'),
              ($1, $2, 'Blue mug', 'walmart.com', '123', 1000, 1000, 2, 'rejected'),
              ($1, $2, 'Red mug', 'walmart', '456', 1000, 1000, 3, 'rejected')`,
      [buyer.id, person],
    );
    const got = await store().inputs({ userId: buyer.id, personId: person, roundId: null, today: TODAY });
    expect([...(got?.excluded ?? [])].sort()).toEqual(["B0REJ", "walmart:123", "walmart:456"]);
    // AI ideas come from Amazon or Walmart (T124), so both stores' rejected AI ideas are titles to avoid.
    expect([...(got?.avoidTitles ?? [])].sort()).toEqual(["Blue mug", "Old kettle", "Red mug"]);
  });

  it("avoidTitles are this person's own, including old round ideas without a person", async () => {
    const buyer = await newUser("Jim");
    const dad = await newPerson(buyer.id, "Dad");
    const mom = await newPerson(buyer.id, "Mom");
    const occasion = (
      await pg.query(
        "insert into concierge.occasions (user_id, person_id, kind) values ($1, $2, 'christmas') returning id",
        [buyer.id, dad],
      )
    ).rows[0].id as string;
    const round = (
      await pg.query(
        `insert into concierge.gift_rounds (user_id, person_id, occasion_id, occasion_year, occasion_date, ship_by_deadline, status)
         values ($1, $2, $3, 2025, '2025-12-25', '2025-12-16', 'skipped') returning id`,
        [buyer.id, dad, occasion],
      )
    ).rows[0].id as string;
    // The same product rejected for Mom, under a title naming her, and for Dad in an old round idea.
    await pg.query(
      `insert into concierge.gift_ideas (user_id, person_id, round_id, title, retailer_product_id, price_cents, est_total_cents, rank, status)
       values ($1, $2, null, 'Mug for Mom Allen', 'B0MUG', 1000, 1000, 1, 'rejected'),
              ($1, null, $3, 'Stoneware mug', 'B0MUG', 1000, 1000, 1, 'rejected')`,
      [buyer.id, mom, round],
    );
    const got = await store().inputs({ userId: buyer.id, personId: dad, roundId: null, today: TODAY });
    expect(got?.excluded).toEqual(["B0MUG"]);
    expect(got?.avoidTitles).toEqual(["Stoneware mug"]);
  });

  async function newRound(userId: string, personId: string, year: number): Promise<string> {
    const occasion = (
      await pg.query(
        `insert into concierge.occasions (user_id, person_id, kind) values ($1, $2, 'christmas')
         on conflict do nothing returning id`,
        [userId, personId],
      )
    ).rows[0]?.id ?? (await pg.query("select id from concierge.occasions where person_id = $1 and kind = 'christmas'", [personId])).rows[0].id;
    return (
      await pg.query(
        `insert into concierge.gift_rounds (user_id, person_id, occasion_id, occasion_year, occasion_date, ship_by_deadline, budget_cents, status)
         values ($1, $2, $3, $4, '2026-12-25', '2026-12-16', 5000, 'generating') returning id`,
        [userId, personId, occasion, year],
      )
    ).rows[0].id as string;
  }

  /** A list owned by someone else, linked to the buyer's person. */
  async function linkedList(buyerId: string, personId: string) {
    const owner = await newUser("List Owner");
    const list = (await pg.query("insert into lists.lists (owner_id, title) values ($1, 'Wishes') returning id, share_token", [owner.id])).rows[0];
    await pg.query("insert into lists.person_links (person_id, buyer_id, list_id, share_token) values ($1, $2, $3, $4)", [
      personId,
      buyerId,
      list.id,
      list.share_token,
    ]);
    let position = 0;
    const item = async (name: string, priceCents: number, url: string | null, asin: string | null = null) =>
      (
        await pg.query(
          "insert into lists.list_items (list_id, position, name, price_cents, product_url, asin) values ($1, $2, $3, $4, $5, $6) returning id",
          [list.id, position++, name, priceCents, url, asin],
        )
      ).rows[0].id as string;
    return { ownerId: owner.id, item };
  }

  async function listIdea(userId: string, personId: string, roundId: string, itemId: string | null, o: { title: string; status: string; total?: number; productId?: string | null }) {
    return (
      await pg.query(
        `insert into concierge.gift_ideas (user_id, person_id, round_id, source, list_item_id, title, retailer_product_id, price_cents, est_total_cents, rank, status)
         values ($1, $2, $3, $4, $5, $6, $7, $8, $8, 1, $9) returning id`,
        [userId, personId, roundId, itemId ? "list" : "generated", itemId, o.title, o.productId ?? null, o.total ?? 1000, o.status],
      )
    ).rows[0].id as string;
  }

  async function order(userId: string, roundId: string, ideaId: string, status: string) {
    await pg.query(
      `insert into concierge.orders (user_id, round_id, idea_id, funding_mode, max_price_cents, fee_cents, status, ship_to, ship_city, ship_state,
                                     margin_cents, zinc_fee_cents, card_fee_bps, card_fee_fixed_cents, max_charge_cents, payment_method_id)
       values ($1, $2, $3, 'connect', 4500, 300, $4, 'recipient', 'Dayton', 'OH', 100, 100, 290, 30, 4900, 'pm_unused')`,
      [userId, roundId, ideaId, status],
    );
  }

  it("listGiftCandidates leaves out claimed items, items on a live order, and items the round already offered", async () => {
    const buyer = await newUser("Jim");
    const person = await newPerson(buyer.id, "Dad");
    // Not linked yet: nothing.
    expect(await listGiftCandidates(admin!, person, null)).toEqual([]);

    const { ownerId, item } = await linkedList(buyer.id, person);
    const open = await item("Open vase", 2500, "https://shop.example/vase");
    const claimed = await item("Lamp", 4000, "https://www.amazon.com/dp/B0LAMP", "B0LAMP");
    const rejected = await item("Scarf", 3000, "https://shop.example/scarf");
    const ordered = await item("Book", 1500, "https://shop.example/book");
    const refunded = await item("Mug", 0, "https://www.amazon.com/dp/B0MUG", "B0MUG");
    await item("No link", 1000, null);
    // A purchase found the store no longer sells it (T128): not offered.
    const removed = await item("Gone kettle", 3500, "https://shop.example/kettle");
    await pg.query("update lists.list_items set unavailable_at = now() where id = $1", [removed]);
    await pg.query("insert into lists.gift_claims (item_id, claimer_id, claimer_name) values ($1, $2, 'Bea')", [claimed, ownerId]);

    const r1 = await newRound(buyer.id, person, 2030);
    await listIdea(buyer.id, person, r1, rejected, { title: "Scarf", status: "rejected" });
    const r2 = await newRound(buyer.id, person, 2031);
    await order(buyer.id, r2, await listIdea(buyer.id, person, r2, ordered, { title: "Book", status: "selected" }), "placed");
    const r3 = await newRound(buyer.id, person, 2032);
    await order(buyer.id, r3, await listIdea(buyer.id, person, r3, refunded, { title: "Mug", status: "selected" }), "refunded");

    const vase = { itemId: open, name: "Open vase", url: "https://shop.example/vase", asin: null, listPriceCents: 2500, imageUrl: null };
    // A refunded order doesn't count as given; a price of 0 means the list has none.
    const mug = { itemId: refunded, name: "Mug", url: "https://www.amazon.com/dp/B0MUG", asin: "B0MUG", listPriceCents: null, imageUrl: null };
    const scarf = { itemId: rejected, name: "Scarf", url: "https://shop.example/scarf", asin: null, listPriceCents: 3000, imageUrl: null };
    // The round that rejected the scarf doesn't offer it again.
    expect(await listGiftCandidates(admin!, person, r1)).toEqual([vase, mug]);
    // Owner, 2026-11-22: a list gift rejected in one round is offered again in another.
    const want = [vase, scarf, mug];
    expect(await listGiftCandidates(admin!, person, r2)).toEqual(want);

    // A round's inputs carry the same list; on demand, none.
    const r4 = await newRound(buyer.id, person, 2033);
    expect((await store().inputs({ userId: buyer.id, personId: person, roundId: r4, today: TODAY }))?.listGifts).toEqual(want);
    expect((await store().inputs({ userId: buyer.id, personId: person, roundId: null, today: TODAY }))?.listGifts).toEqual([]);
  });

  it("a list gift carries its photo only when the lists product stored it in our bucket (T106)", async () => {
    const buyer = await newUser("Jim");
    const person = await newPerson(buyer.id, "Dad");
    const { item } = await linkedList(buyer.id, person);
    const stored = await item("Stored", 2000, "https://www.amazon.com/dp/B0STORED1", "B0STORED1");
    const lookalike = await item("Look-alike", 2000, "https://shop.example/a");
    const guessed = await item("Guessed", 2000, "https://www.amazon.com/dp/B0GUESSED", "B0GUESSED");
    const ours = admin!.storage.from("list-photos").getPublicUrl(`${stored}.jpg`).data.publicUrl;
    const photos: [string, string][] = [
      [stored, ours],
      // The same path on a server the list owner picked.
      [lookalike, `https://photos.example/storage/v1/object/public/list-photos/${lookalike}.jpg`],
      [guessed, "https://images-na.ssl-images-amazon.com/images/P/B0GUESSED.01.LZZZZZZZ.jpg"],
    ];
    for (const [id, url] of photos) await pg.query("update lists.list_items set image_url = $2 where id = $1", [id, url]);

    const round = await newRound(buyer.id, person, 2034);
    const gifts = (await store().inputs({ userId: buyer.id, personId: person, roundId: round, today: TODAY }))?.listGifts ?? [];
    expect(gifts.map((g) => [g.itemId, g.imageUrl])).toEqual([
      [stored, ours],
      [lookalike, null],
      [guessed, null],
    ]);
  });

  it("the run after Too pricey uses the cheapest rejected AI idea's total as its ceiling, ignoring a cheaper list gift", async () => {
    const buyer = await newUser("Jim");
    const person = await newPerson(buyer.id, "Dad");
    const { item } = await linkedList(buyer.id, person);
    const lamp = await item("Grandma's lamp", 900, "https://www.amazon.com/dp/B0LAMP", "B0LAMP");
    const round = await newRound(buyer.id, person, 2030);

    const reject = async (ideaId: string, reason: string) =>
      pg.query("insert into concierge.rejections (user_id, round_id, idea_id, reason_code) values ($1, $2, $3, $4)", [
        buyer.id,
        round,
        ideaId,
        reason,
      ]);
    await reject(await listIdea(buyer.id, person, round, null, { title: "Big kettle", status: "rejected", total: 4000, productId: "B0K1" }), "too_pricey");
    await reject(await listIdea(buyer.id, person, round, null, { title: "Small kettle", status: "rejected", total: 3000, productId: "B0K2" }), "too_pricey");
    await reject(await listIdea(buyer.id, person, round, lamp, { title: "Grandma's lamp", status: "rejected", total: 1000, productId: "B0LAMP" }), "too_pricey");

    const got = await store().inputs({ userId: buyer.id, personId: person, roundId: round, today: TODAY });
    expect(got?.round?.maxTotalCents).toBe(3000);
    // A list gift's title is the list owner's words: never something the AI is told to avoid (T42).
    expect(got?.avoidTitles.sort()).toEqual(["Big kettle", "Small kettle"]);

    // Another round of the same person has no ceiling.
    const fresh = await newRound(buyer.id, person, 2031);
    expect((await store().inputs({ userId: buyer.id, personId: person, roundId: fresh, today: TODAY }))?.round?.maxTotalCents).toBeNull();
  });

  it("save sends photos, sources and list items", async () => {
    const buyer = await newUser("Jim");
    const person = await newPerson(buyer.id, "Dad");
    const { item } = await linkedList(buyer.id, person);
    const vase = await item("Vase", 2500, "https://shop.example/vase");
    const round = await newRound(buyer.id, person, 2030);
    const started = await store().start({ userId: buyer.id, personId: person, roundId: round }, new Date());
    if (!("runId" in started)) throw new Error(`refused: ${started.refused}`);
    await store().save(started.runId, [
      idea({ title: "Vase", retailer: "shop.example", retailerProductId: null, offerId: null, source: "list", listItemId: vase, imageUrl: null }),
      idea({ rank: 2, imageUrl: "https://img.test/rod.jpg" }),
    ]);
    const rows = (
      await pg.query("select source, list_item_id, image_url, retailer_product_id from concierge.gift_ideas where round_id = $1 order by rank", [round])
    ).rows;
    expect(rows).toEqual([
      { source: "list", list_item_id: vase, image_url: null, retailer_product_id: null },
      { source: "generated", list_item_id: null, image_url: "https://img.test/rod.jpg", retailer_product_id: "B0ROD" },
    ]);
  });

  // S4: the checks before a run, on the real store. Both vendors are spies that fail the test if
  // called, so nothing here can reach the AI Gateway or Zinc.
  async function runWithSpies(userId: string, personId: string) {
    const gateway = vi.fn(async () => new Response("{}", { status: 500 }));
    const zinc = vi.fn(async () => new Response("{}", { status: 500 }));
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    try {
      const outcome = await runIdeas(
        { userId, personId, roundId: null, signal: new AbortController().signal },
        {
          store: store(),
          gateway: { base: "http://127.0.0.1:9", apiKey: "gw-test", fetch: gateway as unknown as typeof fetch },
          zinc: { http: { base: "http://127.0.0.1:9", timeoutMs: 1000, fetch: zinc as unknown as typeof fetch }, key: "zn-test" },
          today: "2026-11-17",
          clock: Date.now,
          sleep: async () => {},
          recordCost: costRecorder(() => admin!),
          pagePhoto: async () => ({ ok: false as const, reason: "off" }),
        },
      );
      const runs = await pg.query("select count(*)::int as n from concierge.idea_runs where person_id = $1", [personId]);
      return { outcome, gatewayCalls: gateway.mock.calls.length, zincCalls: zinc.mock.calls.length, runs: runs.rows[0].n as number };
    } finally {
      log.mockRestore();
    }
  }

  it("a run records its AI and lookup costs against itself, adding up to its cost_cents (ALL-144 AC-1)", async () => {
    const before = (await pg.query("select value from concierge.app_settings where key = 'idea_engine_enabled'")).rows[0].value;
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
    const gateway = (async (url: string) =>
      url.endsWith("/v1/models")
        ? json({ data: [{ id: AI_MODELS.ideas, pricing: { input: "0.00001", output: "0.0001", web_search: "10" } }] })
        : json({
            content: [{ type: "text", text: JSON.stringify({ ideas: [{ title: "Rod", search: "fly rod", brand: null, why: "fits" }] }) }],
            usage: { input_tokens: 1234, output_tokens: 1000 },
          })) as unknown as typeof fetch;
    const zinc = (async () => json({}, 503)) as unknown as typeof fetch;
    try {
      await pg.query("update concierge.app_settings set value = '1' where key = 'idea_engine_enabled'");
      const buyer = await newUser("Jim");
      const person = await newPerson(buyer.id, "Dad");
      await addFact(buyer.id, person, "Loves fishing");
      const outcome = await runIdeas(
        { userId: buyer.id, personId: person, roundId: null, signal: new AbortController().signal },
        {
          store: store(),
          gateway: { base: "http://127.0.0.1:9", apiKey: "gw-test", fetch: gateway },
          zinc: { http: { base: "http://127.0.0.1:9", timeoutMs: 1000, fetch: zinc }, key: "zn-test" },
          today: "2026-11-17",
          clock: Date.now,
          sleep: async () => {},
          recordCost: costRecorder(() => admin!),
          pagePhoto: async () => ({ ok: false as const, reason: "off" }),
        },
      );
      expect(outcome).toEqual({ status: "failed" });
      const run = (await pg.query("select id, cost_cents::float8 as cost_cents from concierge.idea_runs where person_id = $1", [person])).rows[0];
      const rows = (
        await pg.query("select kind, cents::float8 as cents, estimated from concierge.cost_events where idea_run_id = $1 order by kind", [run.id])
      ).rows as { kind: string; cents: number; estimated: boolean }[];
      expect(rows).toEqual([
        { kind: "ai_ideas", cents: expect.closeTo(11.234, 4), estimated: false },
        { kind: "lookup_ideas", cents: (await store().settings()).zincLookupCents, estimated: true },
      ]);
      expect(Math.abs(rows[0].cents + rows[1].cents - run.cost_cents)).toBeLessThanOrEqual(1);
    } finally {
      log.mockRestore();
      await pg.query("update concierge.app_settings set value = $1 where key = 'idea_engine_enabled'", [JSON.stringify(before)]);
    }
  });

  it("with idea_engine_enabled 0, or an unpaid buyer, a run calls no vendor and writes no idea_runs row", async () => {
    const before = (await pg.query("select value from concierge.app_settings where key = 'idea_engine_enabled'")).rows[0].value;
    try {
      const buyer = await newUser("Jim");
      const person = await newPerson(buyer.id, "Dad");
      await addFact(buyer.id, person, "Loves fishing");

      await pg.query("update concierge.app_settings set value = '0' where key = 'idea_engine_enabled'");
      expect(await runWithSpies(buyer.id, person)).toEqual({ outcome: { status: "off" }, gatewayCalls: 0, zincCalls: 0, runs: 0 });

      await pg.query("update concierge.app_settings set value = '1' where key = 'idea_engine_enabled'");
      const unpaid = await newUser("Unpaid");
      await pg.query("update concierge.accounts set paid_features = false where user_id = $1", [unpaid.id]);
      const theirs = await newPerson(unpaid.id, "Mum");
      await addFact(unpaid.id, theirs, "Loves gardening");
      expect(await runWithSpies(unpaid.id, theirs)).toEqual({
        outcome: { status: "refused", reason: "not_paid" },
        gatewayCalls: 0,
        zincCalls: 0,
        runs: 0,
      });
    } finally {
      await pg.query("update concierge.app_settings set value = $1 where key = 'idea_engine_enabled'", [before]);
    }
  });

  it("onDemandIdeas shows only the signed-in user's ideas", async () => {
    const buyer = await newUser("Jim");
    const stranger = await newUser("Stranger");
    const person = await newPerson(buyer.id, "Dad");
    const started = await store().start({ userId: buyer.id, personId: person, roundId: null }, new Date());
    if (!("runId" in started)) throw new Error(`refused: ${started.refused}`);
    await store().save(started.runId, [
      idea({ title: "Second", retailerProductId: "B0TWO", rank: 2, overBudget: true }),
      idea({ title: "First", rank: 1 }),
    ]);

    const mine = await onDemandIdeas(await signedIn(buyer.email), person, "2026-11-22");
    expect(mine.map((i) => i.title)).toEqual(["First", "Second"]);
    expect(mine[0]).toMatchObject({
      retailer: "amazon",
      productUrl: "https://www.amazon.com/dp/B0ROD",
      retailerProductId: "B0ROD",
      sellerName: "Amazon",
      priceCents: 2000,
      // The whole card charge on the goods at today's fees.
      totalCents: await chargeToday(2660),
      arriveBy: "2026-11-22",
      // The run's day: arrive-by less the slowest handling and delivery (1 + 4).
      orderedOn: "2026-11-17",
      reason: "He fishes every weekend",
      overBudget: false,
    });
    expect(mine[1].overBudget).toBe(true);

    expect(await onDemandIdeas(await signedIn(stranger.email), person, "2026-11-22")).toEqual([]);
  });

  // ─── a new on-demand run adds to the person's ideas (T119) ──────────────────

  /** One finished on-demand run that saved `ideas`; returns what save said. */
  async function onDemandRun(userId: string, personId: string, ideas: SavedIdea[]): Promise<number> {
    const started = await store().start({ userId, personId, roundId: null }, new Date());
    if (!("runId" in started)) throw new Error(`refused: ${started.refused}`);
    const count = await store().save(started.runId, ideas);
    await store().finish(started.runId, "saved", 30);
    return count;
  }

  const product = (id: string, o: Partial<SavedIdea> = {}) =>
    idea({ title: `Idea ${id}`, retailerProductId: id, productUrl: `https://www.amazon.com/dp/${id}`, arriveBy: null, ...o });

  async function onDemandRows(personId: string) {
    return (
      await pg.query(
        "select retailer_product_id, price_cents, rank from concierge.gift_ideas where person_id = $1 and round_id is null order by rank",
        [personId],
      )
    ).rows as { retailer_product_id: string; price_cents: number; rank: number }[];
  }

  it("on demand, a new run's ideas come first and the earlier ones stay after them, renumbered", async () => {
    const buyer = await newUser("Jim");
    const person = await newPerson(buyer.id, "Dad");
    expect(await onDemandRun(buyer.id, person, [product("B0AAA", { rank: 1 }), product("B0BBB", { rank: 2 }), product("B0CCC", { rank: 3 })])).toBe(3);
    expect(await onDemandRun(buyer.id, person, [product("B0DDD", { rank: 1 })])).toBe(1);
    expect((await onDemandRows(person)).map((r) => [r.retailer_product_id, r.rank])).toEqual([
      ["B0DDD", 1],
      ["B0AAA", 2],
      ["B0BBB", 3],
      ["B0CCC", 4],
    ]);
  });

  it("on demand, a product found again is saved once: the new copy, at today's price, first", async () => {
    const buyer = await newUser("Jim");
    const person = await newPerson(buyer.id, "Dad");
    await onDemandRun(buyer.id, person, [product("B0AAA", { rank: 1 }), product("B0BBB", { rank: 2 })]);
    // Product ids are case-blind, as product_given reads them.
    expect(await onDemandRun(buyer.id, person, [product("b0bbb", { rank: 1, priceCents: 2500 })])).toBe(1);
    expect((await onDemandRows(person)).map((r) => [r.retailer_product_id, r.price_cents, r.rank])).toEqual([
      ["b0bbb", 2500, 1],
      ["B0AAA", 2000, 2],
    ]);
  });

  it("on demand, an earlier idea whose product was since bought or rejected isn't kept", async () => {
    const buyer = await newUser("Jim");
    const person = await newPerson(buyer.id, "Dad");
    await onDemandRun(buyer.id, person, [product("B0AAA", { rank: 1 }), product("B0BBB", { rank: 2 }), product("B0CCC", { rank: 3 })]);
    // B0BBB bought in a round; B0CCC rejected in another.
    const round = await newRound(buyer.id, person, 2026);
    await order(buyer.id, round, await listIdea(buyer.id, person, round, null, { title: "Bought", status: "selected", productId: "B0BBB" }), "placed");
    const other = await newRound(buyer.id, person, 2027);
    await listIdea(buyer.id, person, other, null, { title: "Rejected", status: "rejected", productId: "B0CCC" });
    await onDemandRun(buyer.id, person, [product("B0DDD", { rank: 1 })]);
    expect((await onDemandRows(person)).map((r) => [r.retailer_product_id, r.rank])).toEqual([
      ["B0DDD", 1],
      ["B0AAA", 2],
    ]);
  });

  it("on demand, only earlier AI ideas are kept: one with no product id that isn't an AI idea can't be matched, so it goes", async () => {
    const buyer = await newUser("Jim");
    const person = await newPerson(buyer.id, "Dad");
    const { item } = await linkedList(buyer.id, person);
    const listItemId = await item("A wish", 1000, "https://example.com/wish");
    await onDemandRun(buyer.id, person, [
      product("B0AAA", { rank: 1 }),
      product("unused", { rank: 2, source: "list", listItemId, retailerProductId: null, title: "From a list" }),
    ]);
    await onDemandRun(buyer.id, person, [product("B0DDD", { rank: 1 })]);
    expect((await onDemandRows(person)).map((r) => [r.retailer_product_id, r.rank])).toEqual([
      ["B0DDD", 1],
      ["B0AAA", 2],
    ]);
  });

  it("a round run still saves only its own ideas and leaves the person's on-demand ideas alone", async () => {
    const buyer = await newUser("Jim");
    const person = await newPerson(buyer.id, "Dad");
    await onDemandRun(buyer.id, person, [product("B0AAA", { rank: 1 })]);
    const round = await newRound(buyer.id, person, 2026);
    const started = await store().start({ userId: buyer.id, personId: person, roundId: round }, new Date());
    if (!("runId" in started)) throw new Error(`refused: ${started.refused}`);
    expect(await store().save(started.runId, [product("B0AAA", { rank: 1 }), product("B0EEE", { rank: 2 })])).toBe(2);
    expect((await onDemandRows(person)).map((r) => [r.retailer_product_id, r.rank])).toEqual([["B0AAA", 1]]);
    const inRound = (await pg.query("select retailer_product_id, rank from concierge.gift_ideas where round_id = $1 order by rank", [round])).rows;
    expect(inRound).toEqual([
      { retailer_product_id: "B0AAA", rank: 1 },
      { retailer_product_id: "B0EEE", rank: 2 },
    ]);
  });

  it("on demand, avoidTitles carry the person's earlier AI ideas, so a new run looks for new ones", async () => {
    const buyer = await newUser("Jim");
    const person = await newPerson(buyer.id, "Dad");
    const other = await newPerson(buyer.id, "Mom");
    await addFact(buyer.id, person, "Loves fishing");
    await onDemandRun(buyer.id, person, [product("B0AAA", { title: "Acme fly rod", rank: 1 })]);
    await onDemandRun(buyer.id, other, [product("B0MOM", { title: "A mug for her", rank: 1 })]);
    expect((await store().inputs({ userId: buyer.id, personId: person, roundId: null, today: TODAY }))?.avoidTitles).toEqual(["Acme fly rod"]);
    // A round's run is told only what was given or rejected, as before.
    const round = await newRound(buyer.id, person, 2026);
    expect((await store().inputs({ userId: buyer.id, personId: person, roundId: round, today: TODAY }))?.avoidTitles).toEqual([]);
  });

  // ─── an earlier on-demand idea expires once its arrive-by has passed (T120) ──

  it("on demand, a new run drops earlier ideas whose arrive-by passed everywhere; none, or recent, stay", async () => {
    const buyer = await newUser("Jim");
    const person = await newPerson(buyer.id, "Dad");
    await onDemandRun(buyer.id, person, [
      product("B0OLD", { rank: 1, arriveBy: daysFromToday(-3) }),
      product("B0NONE", { rank: 2, arriveBy: null }),
      // Yesterday in UTC can still be today somewhere: save_ideas leaves it, the reads hide it.
      product("B0YDAY", { rank: 3, arriveBy: daysFromToday(-1) }),
      product("B0SOON", { rank: 4, arriveBy: daysFromToday(4) }),
    ]);
    await onDemandRun(buyer.id, person, [product("B0NEW", { rank: 1 })]);
    expect((await onDemandRows(person)).map((r) => [r.retailer_product_id, r.rank])).toEqual([
      ["B0NEW", 1],
      ["B0NONE", 2],
      ["B0YDAY", 3],
      ["B0SOON", 4],
    ]);
  });

  it("onDemandIdeas hides an idea whose arrive-by is before the buyer's day, and shows one due that day or with none", async () => {
    const buyer = await newUser("Jim");
    const person = await newPerson(buyer.id, "Dad");
    await onDemandRun(buyer.id, person, [
      product("B0PAST", { rank: 1, arriveBy: "2026-12-04" }),
      product("B0DUE", { rank: 2, arriveBy: "2026-12-05" }),
      product("B0NONE", { rank: 3, arriveBy: null }),
    ]);
    const shown = await onDemandIdeas(await signedIn(buyer.email), person, "2026-12-05");
    expect(shown.map((i) => i.retailerProductId)).toEqual(["B0DUE", "B0NONE"]);
  });

  it("on demand, avoidTitles leave out an earlier idea whose arrive-by is before the run's day", async () => {
    const buyer = await newUser("Jim");
    const person = await newPerson(buyer.id, "Dad");
    await onDemandRun(buyer.id, person, [
      product("B0PAST", { title: "Gone rod", rank: 1, arriveBy: "2026-12-04" }),
      product("B0DUE", { title: "Due reel", rank: 2, arriveBy: "2026-12-05" }),
      product("B0NONE", { title: "Undated net", rank: 3, arriveBy: null }),
    ]);
    expect((await store().inputs({ userId: buyer.id, personId: person, roundId: null, today: "2026-12-05" }))?.avoidTitles).toEqual(["Due reel", "Undated net"]);
  });
});
