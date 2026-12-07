// An idea run prices each idea at the tax rate for the person's address, on the real local
// database (E5): the real IdeaStore reads the rate through tax_rate_bps, and save_ideas and the
// re-price after it write the totals. The AI Gateway and Zinc are fetch fakes, so nothing here
// reaches a vendor or spends money.
import { randomUUID } from "node:crypto";
import { createClient } from "@supabase/supabase-js";
import { Client } from "pg";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi, type MockInstance } from "vitest";
import type { Database } from "@gifts-af/core";
import { AI_MODELS } from "@/lib/ai/models";
import { LOCAL_DB, localStack } from "../../../test/local-db";
import type { IdeaStore } from "../ideas/store";

vi.mock("server-only", () => ({}));
const { createSupabaseIdeaStore } = await import("../ideas/store");
const { runIdeas } = await import("../ideas/run");

const stack = await localStack({ api: true });
const SWITCHES = ["tax_by_address_enabled", "idea_engine_enabled"];

// The person's address. None of it may reach the AI or an event (T42, E6).
const STREET = "12 Oak St";
const CITY = "Austin";
const ZIP = "78701";

describe.skipIf(!stack)("an idea run's tax at the person's rate (real local database)", () => {
  let pg: Client;
  const users: string[] = [];
  let was: { key: string; value: string }[];
  let log: MockInstance<typeof console.log>;
  const admin = () =>
    createClient<Database>(stack!.supabase!.url, stack!.supabase!.serviceRoleKey, { auth: { persistSession: false, autoRefreshToken: false } });

  beforeAll(async () => {
    pg = new Client({ connectionString: LOCAL_DB });
    await pg.connect();
    was = (await pg.query("select key, value::text from concierge.app_settings where key = any($1)", [SWITCHES])).rows;
    await pg.query("update concierge.app_settings set value = '1' where key = any($1)", [SWITCHES]);
  });
  afterAll(async () => {
    for (const { key, value } of was) await pg.query("update concierge.app_settings set value = $1::jsonb where key = $2", [value, key]);
    if (users.length) {
      await pg.query("delete from concierge.cost_events where idea_run_id in (select id from concierge.idea_runs where user_id = any($1::uuid[]))", [users]);
      await pg.query("delete from auth.users where id = any($1::uuid[])", [users]);
    }
    await pg.end();
  });
  beforeEach(() => {
    log = vi.spyOn(console, "log").mockImplementation(() => {});
  });
  afterEach(() => log.mockRestore());

  // ─── fixtures ─────────────────────────────────────────────────────────────

  /** A buyer with paid features (every buyer pays by card, planning 72). */
  async function newBuyer(): Promise<string> {
    const id = randomUUID();
    users.push(id);
    await pg.query(
      `insert into auth.users (id, instance_id, aud, role, email, raw_user_meta_data, created_at, updated_at)
       values ($1, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', $2, '{}', now(), now())`,
      [id, `idea-tax-${id}@example.com`],
    );
    await pg.query(
      `insert into concierge.accounts (user_id, paid_features, over_budget_pct) values ($1, true, 20)
       on conflict (user_id) do update set paid_features = true`,
      [id],
    );
    // No budget anywhere, so every idea is kept whatever its tax.
    await pg.query("delete from concierge.budget_defaults where user_id = $1", [id]);
    return id;
  }

  /** A person with a fact to brainstorm from, and a Texas address unless `address` is false. */
  async function newPerson(userId: string, address: boolean): Promise<string> {
    const person = (
      await pg.query("insert into public.people (user_id, name, relationship) values ($1, 'Mary', 'friend') returning id", [userId])
    ).rows[0].id as string;
    if (address) await saveTexasAddress(person);
    await pg.query(
      `insert into concierge.profile_facts (user_id, person_id, category, value, source, active)
       values ($1, $2, 'interest', 'Loves tea', 'question', true)`,
      [userId, person],
    );
    return person;
  }

  async function saveTexasAddress(personId: string) {
    await pg.query(
      `update public.people set recipient_first_name = 'Mary', recipient_last_name = 'Allen', address_line1 = $2, city = $3,
              state = 'TX', zip = $4, country = 'US' where id = $1`,
      [personId, STREET, CITY, ZIP],
    );
  }

  /** A delivered order to the person's ZIP: tax `tax` on subtotal `subtotal`, as Zinc reported it. */
  async function deliveredOrder(userId: string, personId: string, tax: number, subtotal: number) {
    const occasion = await pg.query("insert into concierge.occasions (user_id, person_id, kind, enabled) values ($1, $2, 'christmas', false) returning id", [
      userId,
      personId,
    ]);
    const round = await pg.query(
      `insert into concierge.gift_rounds (user_id, person_id, occasion_id, occasion_year, occasion_date, ship_by_deadline, budget_cents, status, next_action_at)
       values ($1, $2, $3, 2030, current_date + 37, current_date + 30, 5000, 'ordered', now()) returning id`,
      [userId, personId, occasion.rows[0].id],
    );
    const idea = await pg.query(
      `insert into concierge.gift_ideas (user_id, round_id, title, price_cents, est_total_cents, rank, source, status)
       values ($1, $2, 'Mug', $3, $3, 1, 'generated', 'selected') returning id`,
      [userId, round.rows[0].id, subtotal],
    );
    const order = await pg.query(
      `insert into concierge.orders (user_id, round_id, idea_id, funding_mode, max_price_cents, fee_cents, status, subtotal_cents, tax_cents,
                                     ship_to, ship_city, ship_state, address_source,
                                     margin_cents, zinc_fee_cents, card_fee_bps, card_fee_fixed_cents, max_charge_cents, payment_method_id)
       values ($1, $2, $3, 'connect', $4, 300, 'delivered', $4, $5, 'recipient', $6, 'TX', 'own', 100, 100, 290, 30, $4 + 300, 'pm_unused') returning id`,
      [userId, round.rows[0].id, idea.rows[0].id, subtotal, tax, CITY],
    );
    await pg.query(
      `insert into concierge.order_addresses (order_id, user_id, recipient_first_name, recipient_last_name, address_line1, city, state, zip, country)
       values ($1, $2, 'Mary', 'Allen', $3, $4, 'TX', $5, 'US')`,
      [order.rows[0].id, userId, STREET, CITY, ZIP],
    );
  }

  // ─── the run, with fake vendors ───────────────────────────────────────────

  const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
  let prompts: string[];

  /** A Gateway that brainstorms one idea and ranks it first; every prompt is kept. */
  const gateway = (async (url: string, init?: RequestInit) => {
    if (url.endsWith("/v1/models")) {
      return json({ data: [{ id: AI_MODELS.ideas, pricing: { input: "0.00001", output: "0.0001", web_search: "10" } }] });
    }
    const body = JSON.parse(String(init?.body));
    prompts.push(JSON.stringify(body));
    if (body.tools) {
      return json({
        content: [{ type: "text", text: JSON.stringify({ ideas: [{ title: "Tea set", search: "tea set", brand: null, why: "fits" }] }) }],
        usage: { input_tokens: 100, output_tokens: 100 },
      });
    }
    const ids = [...String(body.messages[0].content).matchAll(/- id (c\d+):/g)].map((m) => m[1]);
    return json({ content: [{ type: "text", text: JSON.stringify({ order: ids.map((id) => ({ id, reason: "Fits" })) }) }], usage: { input_tokens: 10, output_tokens: 10 } });
  }) as unknown as typeof fetch;

  /** Zinc: one tea set at `priceCents`, free shipping, with a photo on its search hit. */
  const zinc = (priceCents: number) =>
    (async (input: string) => {
      const url = new URL(input);
      if (url.pathname === "/products/search") {
        return json({ results: [{ product_id: "B0TEA00001", title: "Tea set", price: priceCents, image: "https://img.test/tea.jpg" }] });
      }
      if (url.pathname.endsWith("/offers")) {
        return json({
          offers: [
            {
              offer_id: "offer-tea",
              price: priceCents,
              available: true,
              condition: "New",
              buy_box_winner: true,
              seller: { name: "Amazon", first_party: true },
              handling_days: { max: 1 },
              shipping_options: [{ price: 0, delivery_days: { min: 2, max: 4 } }],
            },
          ],
        });
      }
      return json({ status: "completed", product_id: "B0TEA00001", main_image: "https://img.test/tea.jpg" });
    }) as unknown as typeof fetch;

  async function run(userId: string, personId: string, priceCents: number, store: IdeaStore = createSupabaseIdeaStore(admin())) {
    prompts = [];
    return runIdeas(
      { userId, personId, roundId: null, signal: new AbortController().signal },
      {
        store,
        gateway: { base: "https://gateway.test", apiKey: "gw-test", fetch: gateway },
        zinc: { http: { base: "https://zinc.test", timeoutMs: 1000, fetch: zinc(priceCents) }, key: "zn-test" },
        today: "2026-11-17",
        clock: Date.now,
        sleep: async () => {},
        recordCost: async () => {},
        pagePhoto: async () => ({ ok: false as const, reason: "off" }),
      },
    );
  }

  async function savedIdea(personId: string) {
    const rows = (
      await pg.query(
        "select price_cents, est_shipping_cents, est_tax_cents, goods_cents, est_total_cents from concierge.gift_ideas where person_id = $1 and status = 'proposed'",
        [personId],
      )
    ).rows;
    expect(rows).toHaveLength(1);
    return rows[0] as { price_cents: number; est_shipping_cents: number; est_tax_cents: number; goods_cents: number; est_total_cents: number };
  }

  // ─── the rate ─────────────────────────────────────────────────────────────

  it("AC-1: a person with a Texas address and no orders: $50.00 at Texas plus the buffer, 460", async () => {
    const buyer = await newBuyer();
    const person = await newPerson(buyer, true);
    expect(await run(buyer, person, 5000)).toEqual({ status: "saved", count: 1 });
    const i = await savedIdea(person);
    expect(i).toEqual({ price_cents: 5000, est_shipping_cents: 0, est_tax_cents: 460, goods_cents: 5460, est_total_cents: 5460 });
    const runEvent = log.mock.calls.map((c) => String(c[0])).find((l) => l.includes('"ideas.run"'));
    expect(JSON.parse(runEvent!)).toMatchObject({ tax_source: "state" });
  });

  it("AC-3: a person with no address: the flat 8%, 400", async () => {
    const buyer = await newBuyer();
    const person = await newPerson(buyer, false);
    await run(buyer, person, 5000);
    expect((await savedIdea(person)).est_tax_cents).toBe(400);
  });

  it("AC-4: the buyer's delivered order to that ZIP teaches its rate: 7.75% on $20.00 is 155", async () => {
    const buyer = await newBuyer();
    const person = await newPerson(buyer, true);
    await deliveredOrder(buyer, person, 310, 4000);
    await run(buyer, person, 2000);
    expect((await savedIdea(person)).est_tax_cents).toBe(155);
  });

  it("AC-16: no state, ZIP, city or street reaches the AI or an event", async () => {
    const buyer = await newBuyer();
    const person = await newPerson(buyer, true);
    await run(buyer, person, 5000);
    expect(prompts.length).toBeGreaterThan(0);
    const logged = log.mock.calls.map((c) => String(c[0])).join("\n");
    for (const text of [STREET, CITY, ZIP, "Texas"]) {
      for (const p of prompts) expect(p).not.toContain(text);
      expect(logged).not.toContain(text);
    }
    // No field named for the address ("state" as tax_source's value is where the rate came from).
    expect(logged).not.toMatch(/"(state|zip|city|street|address_line1)":/);
  });

  it("AC-22: an address saved after the run read its rate ends the run's ideas at the new rate", async () => {
    const buyer = await newBuyer();
    const person = await newPerson(buyer, false);
    const real = createSupabaseIdeaStore(admin());
    // The run reads its inputs (no address: flat), then the buyer saves a Texas address mid-run.
    const store: IdeaStore = {
      ...real,
      inputs: async (r) => {
        const got = await real.inputs(r);
        await saveTexasAddress(person);
        return got;
      },
    };
    expect(await run(buyer, person, 5000, store)).toEqual({ status: "saved", count: 1 });
    expect(await savedIdea(person)).toMatchObject({ est_tax_cents: 460, goods_cents: 5460, est_total_cents: 5460 });
  });
});
