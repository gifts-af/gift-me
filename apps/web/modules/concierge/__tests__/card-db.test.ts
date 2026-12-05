// Saving, replacing, reading and removing a card (AC-1, AC-2, AC-13, AC-17, AC-21) on the real
// local database (E5): the SQL start_card_session, save_card and remove_card are the real thing;
// only Stripe is faked (fake-stripe.ts). Skipped when the stack isn't running.
import { randomUUID } from "node:crypto";
import { createClient } from "@supabase/supabase-js";
import { Client } from "pg";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { Database } from "@gifts-af/core";
import { LOCAL_DB, localStack } from "../../../test/local-db";
import { FakeStripe } from "./fake-stripe";

vi.mock("server-only", () => ({}));
const { addCardState, cardBuyer, cardVisitAllowed, finishCardSession, removeCard, saveCardPhone, savedCard, startCardSession, waitingCardGifts, CARD_CONSENT_TEXT } = await import(
  "../stripe/card"
);
const { getAccessState } = await import("../access");
type CardDeps = import("../stripe/card").CardDeps;

const stack = await localStack({ api: true });
const dbUp = stack !== null;
const SITE = "https://giftsaf.test";

describe.skipIf(!dbUp)("saving a card (real local database, fake Stripe)", () => {
  const s = stack?.supabase;
  const admin = s ? createClient<Database>(s.url, s.serviceRoleKey, { auth: { persistSession: false, autoRefreshToken: false } }) : null;
  let pg: Client;
  const users: string[] = [];
  let stripe: FakeStripe;
  let connectWas: string;
  let totalWas: string;

  const deps = (): CardDeps => ({ db: admin!, now: new Date(), stripe: stripe.http(), siteUrl: SITE });

  beforeAll(async () => {
    pg = new Client({ connectionString: LOCAL_DB });
    await pg.connect();
    connectWas = (await pg.query("select value from concierge.app_settings where key = 'connect_enabled'")).rows[0].value;
    await pg.query("update concierge.app_settings set value = '1' where key = 'connect_enabled'");
    // Every visit here takes a place for the day, and this file starts more than everyone's daily
    // total (card_sessions_per_day_total); the tests of that total set it themselves.
    totalWas = (await pg.query("select value from concierge.app_settings where key = 'card_sessions_per_day_total'")).rows[0].value;
    await pg.query("update concierge.app_settings set value = '100000' where key = 'card_sessions_per_day_total'");
  });
  afterAll(async () => {
    await pg.query("update concierge.app_settings set value = $1 where key = 'connect_enabled'", [connectWas]);
    await pg.query("update concierge.app_settings set value = $1 where key = 'card_sessions_per_day_total'", [totalWas]);
    if (users.length) await pg.query("delete from auth.users where id = any($1::uuid[])", [users]);
    await pg.end();
  });
  beforeEach(() => {
    stripe = new FakeStripe("test");
  });

  // ─── fixtures ─────────────────────────────────────────────────────────────

  async function newUser(o: { phone?: string | null; paid?: boolean } = {}): Promise<string> {
    const email = `card-${randomUUID()}@example.test`;
    const { data, error } = await admin!.auth.admin.createUser({ email, password: "local-only-password", email_confirm: true });
    if (error) throw error;
    users.push(data.user.id);
    await pg.query("insert into concierge.accounts (user_id, funding_mode, paid_features, buyer_phone) values ($1, 'zinc_wallet', $3, $2)", [
      data.user.id,
      o.phone === undefined ? "5555550100" : o.phone,
      o.paid ?? true,
    ]);
    return data.user.id;
  }

  async function newRound(userId: string): Promise<{ roundId: string; ideaIds: string[] }> {
    const person = await pg.query("insert into public.people (user_id, name, relationship) values ($1, 'Mary', 'friend') returning id", [userId]);
    const personId = person.rows[0].id as string;
    const occ = await pg.query("insert into concierge.occasions (user_id, person_id, kind) values ($1, $2, 'christmas') returning id", [userId, personId]);
    const round = await pg.query(
      `insert into concierge.gift_rounds (user_id, person_id, occasion_id, occasion_year, occasion_date, ship_by_deadline, budget_cents, status, next_action_at, heads_up_on)
       values ($1, $2, $3, 2030, current_date + 37, current_date + 30, 10000, 'awaiting_approval', now() + interval '1 day', current_date) returning id`,
      [userId, personId, occ.rows[0].id],
    );
    const roundId = round.rows[0].id as string;
    const ideaIds: string[] = [];
    for (const [i, title] of ["Fly rod", "Reel", "Net"].entries()) {
      const idea = await pg.query(
        `insert into concierge.gift_ideas (user_id, round_id, person_id, title, product_url, price_cents, est_total_cents, handling_days_max, delivery_days_min, delivery_days_max, rank, source)
         values ($1, $2, $3, $4, 'https://shop.test/p', 4000, 4100, 2, 3, 5, $5, 'generated') returning id`,
        [userId, roundId, personId, title, i + 1],
      );
      ideaIds.push(idea.rows[0].id as string);
    }
    return { roundId, ideaIds };
  }

  async function newOrder(userId: string, roundId: string, ideaId: string, status: string, pm: string | null, failure: string | null = null) {
    const r = await pg.query(
      `insert into concierge.orders (user_id, round_id, idea_id, funding_mode, max_price_cents, fee_cents, ship_to, ship_city, ship_state, status, failure_type,
                                     margin_cents, zinc_fee_cents, card_fee_bps, card_fee_fixed_cents, max_charge_cents, payment_method_id)
       values ($1, $2, $3, 'connect', 4500, 300, 'recipient', 'Dayton', 'OH', $4, $5, 100, 100, 290, 30, 4900, $6) returning id`,
      [userId, roundId, ideaId, status, failure, pm ?? "pm_unused"],
    );
    return r.rows[0].id as string;
  }

  const account = async (userId: string) =>
    (await pg.query("select buyer_phone, stripe_customer_id, stripe_payment_method_id from concierge.accounts where user_id = $1", [userId])).rows[0];

  async function startedFromRound(userId: string, ideas = 2) {
    const r = await newRound(userId);
    const out = await startCardSession(deps(), { userId, from: { roundId: r.roundId, ideaIds: r.ideaIds.slice(0, ideas) } });
    if (typeof out === "string") throw new Error(`start returned ${out}`);
    const sessionId = [...stripe.sessions.keys()].at(-1)!;
    return { ...r, url: out.url, sessionId };
  }

  /** Start from Settings and finish on Stripe's page, saving a card. */
  async function saveCard(userId: string): Promise<string> {
    const out = await startCardSession(deps(), { userId, from: "settings" });
    if (typeof out === "string") throw new Error(`start returned ${out}`);
    const sessionId = [...stripe.sessions.keys()].at(-1)!;
    const pm = stripe.complete(sessionId);
    const done = await finishCardSession(deps(), { userId, sessionId });
    expect(done).toEqual({ status: "saved", backTo: "/settings/paying" });
    return pm;
  }

  // ─── starting ─────────────────────────────────────────────────────────────

  it("AC-12: is off, with no Stripe call, while connect_enabled isn't 1", async () => {
    const u = await newUser();
    await pg.query("update concierge.app_settings set value = '0' where key = 'connect_enabled'");
    try {
      expect(await startCardSession(deps(), { userId: u, from: "settings" })).toBe("off");
    } finally {
      await pg.query("update concierge.app_settings set value = '1' where key = 'connect_enabled'");
    }
    expect(stripe.requests).toEqual([]);
  });

  it("AC-19: while the concierge is closed, only an account with paid features may start one, with no Stripe call otherwise", async () => {
    const setOpen = (v: string) => pg.query("update concierge.app_settings set value = $1 where key = 'concierge_open'", [v]);
    const openWas = (await pg.query("select value::text as v from concierge.app_settings where key = 'concierge_open'")).rows[0].v as string;
    const newcomer = await newUser({ paid: false });
    const flagged = await newUser();
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    try {
      await setOpen("0");
      expect(await startCardSession(deps(), { userId: newcomer, from: "settings" })).toBe("off");
      expect(stripe.requests).toEqual([]);
      const line = log.mock.calls.map((c) => String(c[0])).find((l) => l.includes('"card.session_refused"'));
      expect(JSON.parse(line!)).toMatchObject({ user_id: newcomer, reason: "closed" });
      expect(line).not.toMatch(/@|cus_|pm_/);

      // Someone who already has paid features (the admin flag, or a card to replace) still may.
      expect(await startCardSession(deps(), { userId: flagged, from: "settings" })).toHaveProperty("url");
      // A saved card on card payments is paid features too: Replace keeps working while closed.
      await saveCard(flagged);
      await pg.query("update concierge.accounts set funding_mode = 'connect', paid_features = false where user_id = $1", [flagged]);
      expect(await startCardSession(deps(), { userId: flagged, from: "settings" })).toHaveProperty("url");

      // Open, anyone may.
      await setOpen("1");
      expect(await startCardSession(deps(), { userId: newcomer, from: "settings" })).toHaveProperty("url");
    } finally {
      log.mockRestore();
      await setOpen(openWas);
    }
  });

  it("AC-1, AC-21: creates a customer with our user id only and a card-only setup session", async () => {
    const u = await newUser();
    const { roundId, url, sessionId } = await startedFromRound(u);
    expect(url).toMatch(/^https:\/\/checkout\.stripe\.test\//);

    const [cust, sess] = stripe.requests;
    expect(cust.path).toBe("/v1/customers");
    expect([...cust.body.keys()]).toEqual(["metadata[user_id]"]);
    expect(cust.body.get("metadata[user_id]")).toBe(u);
    expect(cust.idempotencyKey).toContain(u);

    expect(sess.path).toBe("/v1/checkout/sessions");
    const b = sess.body;
    expect(b.get("mode")).toBe("setup");
    expect(b.get("currency")).toBe("usd");
    expect(b.getAll("payment_method_types[0]")).toEqual(["card"]);
    expect([...b.keys()].filter((k) => k.startsWith("payment_method_types"))).toEqual(["payment_method_types[0]"]);
    expect([...b.keys()].some((k) => k.startsWith("customer_update"))).toBe(false);
    expect(b.get("customer")).toBe([...stripe.customers.keys()][0]);
    expect(b.get("success_url")).toBe(`${SITE}/rounds/card/return?session_id={CHECKOUT_SESSION_ID}`);
    expect(b.get("cancel_url")).toBe(`${SITE}/rounds/card/return?session_id={CHECKOUT_SESSION_ID}`);
    expect(b.get("custom_text[submit][message]")).toBe(CARD_CONSENT_TEXT);

    // No email, name or phone goes to Stripe (T42).
    // (branding_settings[display_name] is our own name, GiftsAF.)
    for (const r of stripe.requests) {
      expect([...r.body.values()].join(" ")).not.toMatch(/example\.test|Mary|5555550100/i);
      expect([...r.body.keys()].filter((k) => k !== "branding_settings[display_name]").join(" ")).not.toMatch(/email|name|phone/i);
    }

    // The customer is on the account at once, and the visit is recorded.
    expect((await account(u)).stripe_customer_id).toBe(b.get("customer"));
    const row = (await pg.query("select user_id, round_id from concierge.card_sessions where stripe_session_id = $1", [sessionId])).rows[0];
    expect(row).toEqual({ user_id: u, round_id: roundId });
  });

  it("AC-2: refuses another buyer's round, saving no visit", async () => {
    const me = await newUser();
    const other = await newUser();
    const theirs = await newRound(other);
    expect(await startCardSession(deps(), { userId: me, from: { roundId: theirs.roundId, ideaIds: [] } })).toBe("not_yours");
    expect((await pg.query("select count(*)::int as n from concierge.card_sessions where user_id = $1", [me])).rows[0].n).toBe(0);
  });

  it("AC-2: refuses another buyer's round, ideas or failed order before any Stripe call", async () => {
    const me = await newUser();
    const other = await newUser();
    const mine = await newRound(me);
    const theirs = await newRound(other);
    const theirFailed = await newOrder(other, theirs.roundId, theirs.ideaIds[0], "failed", null, "card_needed");
    for (const from of [
      { roundId: theirs.roundId, ideaIds: [] },
      { roundId: mine.roundId, ideaIds: [theirs.ideaIds[0]] },
      { roundId: mine.roundId, ideaIds: [], failedOrderId: theirFailed },
      { roundId: theirs.roundId, ideaIds: [], failedOrderId: theirFailed },
    ]) {
      expect(await startCardSession(deps(), { userId: me, from })).toBe("not_yours");
    }
    expect(stripe.requests).toEqual([]);
    expect((await account(me)).stripe_customer_id).toBeNull();
  });

  it("T42: the customer is saved at once, so a failed session start leaves it saved and the next start reuses it", async () => {
    const u = await newUser();
    stripe.sessionStatus = 500;
    await expect(startCardSession(deps(), { userId: u, from: "settings" })).rejects.toThrow();
    const created = [...stripe.customers.keys()];
    expect(created).toHaveLength(1);
    expect((await account(u)).stripe_customer_id).toBe(created[0]);

    // A day later Stripe's idempotency key has expired: still no second customer.
    stripe = new FakeStripe("test");
    const out = await startCardSession(deps(), { userId: u, from: "settings" });
    expect(out).toHaveProperty("url");
    expect(stripe.requests.filter((r) => r.path === "/v1/customers")).toEqual([]);
    expect(stripe.requests.find((r) => r.path === "/v1/checkout/sessions")?.body.get("customer")).toBe(created[0]);
  });

  it("T42: a customer saved by another start meanwhile wins; ours is left unused and logged without ids", async () => {
    const u = await newUser();
    stripe.afterCustomer = async () => {
      await pg.query("update concierge.accounts set stripe_customer_id = 'cus_other_start' where user_id = $1", [u]);
    };
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    try {
      expect(await startCardSession(deps(), { userId: u, from: "settings" })).toHaveProperty("url");
      const raced = log.mock.calls.map((c) => JSON.parse(String(c[0])) as Record<string, unknown>).filter((e) => e.event === "card.customer_raced");
      expect(raced).toEqual([expect.objectContaining({ user_id: u })]);
      expect(JSON.stringify(raced)).not.toMatch(/cus_/);
    } finally {
      log.mockRestore();
    }
    expect((await account(u)).stripe_customer_id).toBe("cus_other_start");
    expect(stripe.requests.find((r) => r.path === "/v1/checkout/sessions")?.body.get("customer")).toBe("cus_other_start");
  });

  it("AC-5: asks for no phone: a visit starts with none saved, and saves none", async () => {
    const u = await newUser({ phone: null });
    const out = await startCardSession(deps(), { userId: u, from: { kind: "give" } });
    expect(out).toHaveProperty("url");
    expect((await account(u)).buyer_phone).toBeNull();
  });

  // ─── the daily cap on visits ──────────────────────────────────────────────

  const placesTaken = async (userId: string) =>
    (await pg.query("select count(*)::int as n from concierge.card_session_starts where user_id = $1", [userId])).rows[0].n as number;

  it("AC-17: past card_sessions_per_day for the account, refused before any Stripe call and logged with which limit", async () => {
    const u = await newUser();
    const perDay = Number((await pg.query("select value from concierge.app_settings where key = 'card_sessions_per_day'")).rows[0].value);
    for (let i = 0; i < perDay; i++) await pg.query("insert into concierge.card_session_starts (user_id) values ($1)", [u]);
    // A Stripe that fails the test if it's called at all.
    const http = stripe.http();
    const failing = { ...http, fetch: (async () => expect.fail("Stripe was called")) as unknown as typeof http.fetch };
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    try {
      expect(await startCardSession({ ...deps(), stripe: failing }, { userId: u, from: { kind: "give" } })).toBe("limit");
      expect((await account(u)).stripe_customer_id).toBeNull();
      const line = log.mock.calls.map((c) => String(c[0])).find((l) => l.includes('"card.session_refused"'));
      expect(JSON.parse(line!)).toEqual({ event: "card.session_refused", at: expect.any(String), user_id: u, reason: "limit", limit: "user" });
    } finally {
      log.mockRestore();
    }
    expect(await placesTaken(u)).toBe(perDay);
  });

  it("AC-17: past everyone's card_sessions_per_day_total, refused before any Stripe call, with an alert", async () => {
    const u = await newUser();
    const today = (
      await pg.query(
        "select count(*)::int as n from concierge.card_session_starts where created_at >= date_trunc('day', now() at time zone 'UTC') at time zone 'UTC'",
      )
    ).rows[0].n as number;
    await pg.query("update concierge.app_settings set value = $1 where key = 'card_sessions_per_day_total'", [String(today)]);
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    try {
      expect(await startCardSession(deps(), { userId: u, from: "settings" })).toBe("limit");
      expect(stripe.requests).toEqual([]);
      const line = log.mock.calls.map((c) => String(c[0])).find((l) => l.includes('"card.session_refused"'));
      expect(JSON.parse(line!)).toEqual({ event: "card.session_refused", at: expect.any(String), user_id: u, reason: "limit", limit: "total", alert: true });
    } finally {
      log.mockRestore();
      await pg.query("update concierge.app_settings set value = '100000' where key = 'card_sessions_per_day_total'");
    }
    expect(await placesTaken(u)).toBe(0);
  });

  it("AC-17: each visit takes a place; one refused as off, closed or not theirs takes none", async () => {
    const u = await newUser({ paid: false });
    const other = await newUser();
    const theirs = await newRound(other);
    const openWas = await openNow();
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    try {
      await setOpen("1");
      expect(await startCardSession(deps(), { userId: u, from: { kind: "give" } })).toHaveProperty("url");
      expect(await placesTaken(u)).toBe(1);
      expect(await startCardSession(deps(), { userId: u, from: { roundId: theirs.roundId, ideaIds: [] } })).toBe("not_yours");
      await pg.query("update concierge.app_settings set value = '0' where key = 'connect_enabled'");
      expect(await startCardSession(deps(), { userId: u, from: { kind: "give" } })).toBe("off");
      await pg.query("update concierge.app_settings set value = '1' where key = 'connect_enabled'");
      await setOpen("0");
      expect(await startCardSession(deps(), { userId: u, from: { kind: "give" } })).toBe("off");
      expect(await placesTaken(u)).toBe(1);
    } finally {
      log.mockRestore();
      await pg.query("update concierge.app_settings set value = '1' where key = 'connect_enabled'");
      await setOpen(openWas);
    }
  });

  // ─── where a visit goes back to ───────────────────────────────────────────

  async function newPerson(userId: string): Promise<string> {
    return (await pg.query("insert into public.people (user_id, name, relationship) values ($1, 'Jennifer', 'friend') returning id", [userId])).rows[0]
      .id as string;
  }

  /** Starts a visit from `from`, finishes Stripe's page (saving a card unless `cancel`), and comes back. */
  async function visit(userId: string, from: Parameters<typeof startCardSession>[1]["from"], cancel = false) {
    const out = await startCardSession(deps(), { userId, from });
    if (typeof out === "string") throw new Error(`start returned ${out}`);
    const sessionId = [...stripe.sessions.keys()].at(-1)!;
    if (!cancel) stripe.complete(sessionId);
    return finishCardSession(deps(), { userId, sessionId });
  }

  it("AC-5: a visit from Give comes back to Give, saying the card is saved; cancelled, to Give", async () => {
    const u = await newUser();
    expect(await visit(u, { kind: "give" })).toEqual({ status: "saved", backTo: "/give?card=saved" });
    expect(await visit(u, { kind: "give" }, true)).toEqual({ status: "cancelled", backTo: "/give" });
    const rows = (await pg.query("select return_kind, return_person_id, round_id from concierge.card_sessions where user_id = $1", [u])).rows;
    expect(rows).toEqual([
      { return_kind: "give", return_person_id: null, round_id: null },
      { return_kind: "give", return_person_id: null, round_id: null },
    ]);
  });

  it("AC-5: a visit from a person's page or their Gift ideas comes back there", async () => {
    const u = await newUser();
    const p = await newPerson(u);
    expect(await visit(u, { kind: "person", personId: p })).toEqual({ status: "saved", backTo: `/people/${p}` });
    expect(await visit(u, { kind: "ideas", personId: p }, true)).toEqual({ status: "cancelled", backTo: `/people/${p}/ideas` });
  });

  it("AC-5: a person removed while the buyer was on Stripe's page sends them to Give", async () => {
    const u = await newUser();
    const p = await newPerson(u);
    const out = await startCardSession(deps(), { userId: u, from: { kind: "person", personId: p } });
    if (typeof out === "string") throw new Error(`start returned ${out}`);
    const sessionId = [...stripe.sessions.keys()].at(-1)!;
    // Removed from the app (soft delete), as Delete does.
    await pg.query("update public.people set deleted_at = now() where id = $1", [p]);
    expect(await finishCardSession(deps(), { userId: u, sessionId })).toEqual({ status: "cancelled", backTo: "/give" });
  });

  it("AC-5: a person who isn't the buyer's own, or is deleted, is refused before any Stripe call", async () => {
    const me = await newUser();
    const other = await newUser();
    const theirs = await newPerson(other);
    const gone = await newPerson(me);
    await pg.query("update public.people set deleted_at = now() where id = $1", [gone]);
    for (const from of [
      { kind: "person", personId: theirs },
      { kind: "ideas", personId: theirs },
      { kind: "person", personId: gone },
      { kind: "ideas", personId: "not-an-id" },
    ] as const) {
      expect(await startCardSession(deps(), { userId: me, from })).toBe("not_yours");
    }
    expect(stripe.requests).toEqual([]);
    expect(await placesTaken(me)).toBe(0);
  });

  it("AC-5: start_card_visit checks the target itself, and writes nothing for a bad one", async () => {
    const me = await newUser();
    const other = await newUser();
    const theirs = await newPerson(other);
    const mine = await newPerson(me);
    const r = await newRound(me);
    const start = async (kind: string | null, person: string | null, round: string | null = null) =>
      (
        await pg.query("select concierge.start_card_visit($1::uuid, $2, 'cus_visit_' || $1::text, $3, $4::uuid, $5::uuid, null, null) as r", [
          me,
          `cs_test_${randomUUID().replaceAll("-", "")}`,
          kind,
          person,
          round,
        ])
      ).rows[0].r as string;
    expect(await start("person", theirs)).toBe("not_yours");
    expect(await start("ideas", theirs)).toBe("not_yours");
    expect(await start("person", null)).toBe("not_yours");
    expect(await start("give", mine)).toBe("not_yours");
    expect(await start("give", null, r.roundId)).toBe("not_yours");
    expect(await start("elsewhere", null)).toBe("not_yours");
    expect((await pg.query("select count(*)::int as n from concierge.card_sessions where user_id = $1", [me])).rows[0].n).toBe(0);
    expect(await start("ideas", mine)).toBe("ok");
    expect((await pg.query("select return_kind, return_person_id from concierge.card_sessions where user_id = $1", [me])).rows).toEqual([
      { return_kind: "ideas", return_person_id: mine },
    ]);
    // Server only: a signed-in client can't call it.
    const grant = await pg.query(
      "select has_function_privilege('authenticated', 'concierge.start_card_visit(uuid, text, text, text, uuid, uuid, uuid[], uuid)', 'execute') as g",
    );
    expect(grant.rows[0].g).toBe(false);
  });

  // ─── coming back ──────────────────────────────────────────────────────────

  it("AC-1: saves the card and sends the buyer back to the same gift; a replayed return is used", async () => {
    const u = await newUser();
    const { roundId, ideaIds, sessionId } = await startedFromRound(u);
    const pm = stripe.complete(sessionId);
    expect(await finishCardSession(deps(), { userId: u, sessionId })).toEqual({
      status: "saved",
      backTo: `/rounds/${roundId}/buy?ideas=${ideaIds.slice(0, 2).join(",")}`,
    });
    expect((await account(u)).stripe_payment_method_id).toBe(pm);
    expect(await finishCardSession(deps(), { userId: u, sessionId })).toBe("used");
  });

  it("AC-2: a cancelled visit saves nothing and goes back to the gift", async () => {
    const u = await newUser();
    const { roundId, sessionId } = await startedFromRound(u, 0);
    expect(await finishCardSession(deps(), { userId: u, sessionId })).toEqual({ status: "cancelled", backTo: `/rounds/${roundId}` });
    expect((await account(u)).stripe_payment_method_id).toBeNull();
  });

  it("AC-2: a session Stripe reports complete but whose setup didn't succeed saves nothing", async () => {
    const u = await newUser();
    const { sessionId } = await startedFromRound(u);
    stripe.complete(sessionId, { siStatus: "requires_action" });
    expect(await finishCardSession(deps(), { userId: u, sessionId })).toMatchObject({ status: "cancelled" });
    expect((await account(u)).stripe_payment_method_id).toBeNull();
  });

  it("AC-2: another buyer's return link, or an unknown one, saves nothing", async () => {
    const owner = await newUser();
    const other = await newUser();
    const { sessionId } = await startedFromRound(owner);
    stripe.complete(sessionId);
    expect(await finishCardSession(deps(), { userId: other, sessionId })).toBe("not_yours");
    expect(await finishCardSession(deps(), { userId: other, sessionId: "cs_test_nothere" })).toBe("not_yours");
    expect(await finishCardSession(deps(), { userId: other, sessionId: "not a session" })).toBe("not_yours");
    expect((await account(owner)).stripe_payment_method_id).toBeNull();
    expect((await account(other)).stripe_payment_method_id).toBeNull();
  });

  it.each([
    ["the customer differs", (x: { customer: string | null; mode: string; livemode: boolean }) => void (x.customer = "cus_someone_else")],
    ["the mode isn't setup", (x: { mode: string }) => void (x.mode = "payment")],
    ["it's a live session on a test key", (x: { livemode: boolean }) => void (x.livemode = true)],
  ])("AC-2: saves nothing when %s", async (_why, change) => {
    const u = await newUser();
    const { sessionId } = await startedFromRound(u);
    stripe.complete(sessionId);
    change(stripe.sessions.get(sessionId)! as never);
    expect(await finishCardSession(deps(), { userId: u, sessionId })).toBe("not_yours");
    expect((await account(u)).stripe_payment_method_id).toBeNull();
  });

  it("AC-2: saves nothing when the card isn't set up for later charges", async () => {
    const u = await newUser();
    const { sessionId } = await startedFromRound(u);
    stripe.complete(sessionId, { usage: "on_session" });
    expect(await finishCardSession(deps(), { userId: u, sessionId })).toBe("not_yours");
    expect((await account(u)).stripe_payment_method_id).toBeNull();
  });

  it("AC-2: a visit older than card_session_minutes is used", async () => {
    const u = await newUser();
    const { sessionId } = await startedFromRound(u);
    stripe.complete(sessionId);
    await pg.query(
      "update concierge.card_sessions set created_at = now() - make_interval(mins => concierge.setting_int('card_session_minutes') + 1) where stripe_session_id = $1",
      [sessionId],
    );
    expect(await finishCardSession(deps(), { userId: u, sessionId })).toBe("used");
    expect((await account(u)).stripe_payment_method_id).toBeNull();
  });

  it("goes back to the fix page for a failed gift", async () => {
    const u = await newUser();
    const r = await newRound(u);
    const failed = await newOrder(u, r.roundId, r.ideaIds[0], "failed", null, "card_needed");
    await startCardSession(deps(), { userId: u, from: { roundId: r.roundId, ideaIds: [], failedOrderId: failed } });
    const sessionId = [...stripe.sessions.keys()].at(-1)!;
    stripe.complete(sessionId);
    expect(await finishCardSession(deps(), { userId: u, sessionId })).toEqual({ status: "saved", backTo: `/rounds/${r.roundId}/fix/${failed}` });
  });

  // ─── replacing, reading and removing ─────────────────────────────────────

  it("AC-13: Replace reuses the customer and detaches the old card; Remove detaches the rest", async () => {
    const u = await newUser();
    const first = await saveCard(u);
    const second = await saveCard(u);
    expect(stripe.requests.filter((r) => r.path === "/v1/customers")).toHaveLength(1);
    const cus = (await account(u)).stripe_customer_id as string;
    expect(stripe.cards.get(cus)).toEqual([second]);
    expect((await account(u)).stripe_payment_method_id).toBe(second);
    expect(first).not.toBe(second);

    expect(await removeCard(deps(), u)).toBe("ok");
    expect(stripe.cards.get(cus)).toEqual([]);
    expect((await account(u)).stripe_payment_method_id).toBeNull();
    expect((await account(u)).stripe_customer_id).toBe(cus);
  });

  it("AC-13: keeps a card an unconfirmed order was sent on, so Zinc can still capture its hold", async () => {
    const u = await newUser();
    const pm = await saveCard(u);
    const r = await newRound(u);
    await newOrder(u, r.roundId, r.ideaIds[0], "unconfirmed", pm);
    expect(await removeCard(deps(), u)).toBe("ok");
    const cus = (await account(u)).stripe_customer_id as string;
    expect(stripe.cards.get(cus)).toEqual([pm]);
    expect((await account(u)).stripe_payment_method_id).toBeNull();
  });

  it("AC-13: refuses Remove while an order is placing, with no Stripe call", async () => {
    const u = await newUser();
    const pm = await saveCard(u);
    const r = await newRound(u);
    await newOrder(u, r.roundId, r.ideaIds[0], "placing", pm);
    stripe.requests = [];
    expect(await removeCard(deps(), u)).toBe("placing");
    expect(stripe.requests).toEqual([]);
    expect((await account(u)).stripe_payment_method_id).toBe(pm);
  });

  it("AC-13: a failed detach is reported and logged, with no ids", async () => {
    const u = await newUser();
    const pm = await saveCard(u);
    stripe.failDetach.add(pm);
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    try {
      expect(await removeCard(deps(), u)).toBe("detach_failed");
      const lines = log.mock.calls.map((c) => String(c[0]));
      const line = lines.find((l) => l.includes('"card.detach_failed"'));
      expect(line).toBeDefined();
      expect(line).not.toMatch(/pm_|cus_|sk_/);
    } finally {
      log.mockRestore();
    }
    expect((await account(u)).stripe_payment_method_id).toBeNull();
  });

  it("reads the saved card's brand and last four live from Stripe, or null without one", async () => {
    const u = await newUser();
    expect(await savedCard(deps(), u)).toBeNull();
    await saveCard(u);
    expect(await savedCard(deps(), u)).toEqual({ brand: "visa", last4: "4242" });
  });
  it("tells the screens how a buyer pays: a wallet buyer gets today's screens", async () => {
    const u = await newUser();
    expect(await cardBuyer(deps(), u)).toEqual({ mode: "zinc_wallet" });
  });

  it("AC-12, AC-17: a card buyer's switch, card, phone and today's fee settings, without card details", async () => {
    const u = await newUser({ phone: null });
    await pg.query("update concierge.accounts set funding_mode = 'connect' where user_id = $1", [u]);
    const before = await cardBuyer(deps(), u);
    expect(before).toMatchObject({
      mode: "connect",
      on: true,
      hasCard: false,
      phone: null,
      payer: { mode: "connect", fees: { marginCents: 45, zincFeeCents: 100, cardFeeBps: 290, cardFeeFixedCents: 30 } },
      fee: { label: "GiftsAF fee", pricingNote: "At cost, shared by everyone", zincFeeCents: 100, aiCents: 25, runningCents: 20, cardFeeBps: 290, cardFeeFixedCents: 30 },
    });
    await pg.query("update concierge.accounts set stripe_customer_id = 'cus_x', stripe_payment_method_id = 'pm_x' where user_id = $1", [u]);
    expect(await saveCardPhone(deps(), u, "(212) 555-0200")).toBe("ok");
    await pg.query("update concierge.app_settings set value = '0' where key = 'connect_enabled'");
    try {
      expect(await cardBuyer(deps(), u)).toMatchObject({ on: false, hasCard: true, phone: "2125550200" });
    } finally {
      await pg.query("update concierge.app_settings set value = '1' where key = 'connect_enabled'");
    }
    expect(stripe.requests).toEqual([]);
  });

  it("AC-17: saves a card buyer's phone only when it's a valid US number, and never a wallet buyer's here", async () => {
    const card = await newUser({ phone: null });
    await pg.query("update concierge.accounts set funding_mode = 'connect' where user_id = $1", [card]);
    expect(await saveCardPhone(deps(), card, "123")).toBe("bad_phone");
    // A fictional 555-01xx number, which Zinc refuses at order time.
    expect(await saveCardPhone(deps(), card, "(555) 555-0100")).toBe("bad_phone");
    expect((await account(card)).buyer_phone).toBeNull();
    const wallet = await newUser({ phone: null });
    expect(await saveCardPhone(deps(), wallet, "5555550102")).toBe("not_card");
    expect((await account(wallet)).buyer_phone).toBeNull();
  });

  it("AC-17: fifty card-page visits at once from one account reserve exactly card_sessions_per_day (5)", async () => {
    const u = await newUser();
    const clients = await Promise.all(
      Array.from({ length: 50 }, async () => {
        const c = new Client({ connectionString: LOCAL_DB });
        await c.connect();
        await c.query("set statement_timeout = 10000");
        await c.query("set role service_role");
        return c;
      }),
    );
    try {
      const answers = await Promise.all(
        clients.map(async (c) => (await c.query("select concierge.reserve_card_session($1) as r", [u])).rows[0].r as string),
      );
      expect(answers.filter((a) => a === "ok")).toHaveLength(5);
      expect(answers.filter((a) => a === "user_limit")).toHaveLength(45);
      const { rows } = await pg.query("select count(*)::int as n from concierge.card_session_starts where user_id = $1", [u]);
      expect(rows[0].n).toBe(5);
    } finally {
      await Promise.all(clients.map((c) => c.end()));
    }
  });

  // ─── open to everyone ─────────────────────────────────────────────────────

  /** A fresh sign-up: no accounts row at all. */
  async function bareUser(): Promise<string> {
    const { data, error } = await admin!.auth.admin.createUser({ email: `card-${randomUUID()}@example.test`, password: "local-only-password", email_confirm: true });
    if (error) throw error;
    users.push(data.user.id);
    return data.user.id;
  }

  const setOpen = (v: string) => pg.query("update concierge.app_settings set value = $1 where key = 'concierge_open'", [v]);
  const openNow = async () => (await pg.query("select value::text as v from concierge.app_settings where key = 'concierge_open'")).rows[0].v as string;

  /** The user's own client, signed in, as readAccess uses it: the function's caller rule applies. */
  async function signedIn(userId: string) {
    const { data, error } = await admin!.auth.admin.getUserById(userId);
    if (error) throw error;
    const db = createClient<Database>(s!.url, s!.publishableKey, { auth: { persistSession: false, autoRefreshToken: false } });
    const r = await db.auth.signInWithPassword({ email: data.user.email!, password: "local-only-password" });
    if (r.error) throw r.error;
    return db;
  }

  it("AC-2: access is read through has_concierge_access as the signed-in user: a saved card lets an account in with its flag off", async () => {
    const u = await newUser({ paid: false });
    const other = await newUser({ paid: false });
    await pg.query("update concierge.accounts set funding_mode = 'connect', concierge_access = false where user_id = any($1::uuid[])", [[u, other]]);
    const mine = await signedIn(u);
    const openWas = await openNow();
    try {
      await setOpen("0");
      expect(await getAccessState(mine, u)).toEqual({ access: false });
      await setOpen("1");
      expect(await getAccessState(mine, u)).toEqual({ access: true });
      await saveCard(u);
      await saveCard(other);
      await setOpen("0");
      expect(await getAccessState(mine, u)).toEqual({ access: true });
      // Asking about someone else answers no, even though their card would let them in (AC-11).
      expect(await getAccessState(mine, other)).toEqual({ access: false });
      expect(await getAccessState(admin!, other)).toEqual({ access: true });
    } finally {
      await setOpen(openWas);
    }
  });

  it("AC-14: a fresh account with no row is a card buyer with no card, never a wallet buyer", async () => {
    const u = await bareUser();
    expect(await cardBuyer(deps(), u)).toMatchObject({ mode: "connect", on: true, hasCard: false, phone: null });
  });

  it("AC-14: a card visit is allowed while the concierge is open, or with paid features, the rule startCardSession uses", async () => {
    const fresh = await bareUser();
    const flagged = await newUser();
    const openWas = await openNow();
    try {
      await setOpen("0");
      expect(await cardVisitAllowed(deps(), fresh)).toBe(false);
      expect(await cardVisitAllowed(deps(), flagged)).toBe(true);
      await setOpen("1");
      expect(await cardVisitAllowed(deps(), fresh)).toBe(true);
    } finally {
      await setOpen(openWas);
    }
  });

  it("AC-4, Q6: the Add a card prompt shows only while a card visit would be allowed, paused while card payments are", async () => {
    const fresh = await bareUser();
    const wallet = await newUser({ paid: false });
    const flagged = await newUser();
    await pg.query("update concierge.accounts set funding_mode = 'connect' where user_id = $1", [flagged]);
    const carded = await newUser({ paid: false });
    await pg.query("update concierge.accounts set funding_mode = 'connect', stripe_customer_id = 'cus_x', stripe_payment_method_id = 'pm_x' where user_id = $1", [carded]);
    const openWas = await openNow();
    try {
      await setOpen("1");
      expect(await addCardState(deps(), fresh)).toBe("add");
      // A wallet buyer, an admin-flag account and one with a card are never asked.
      expect(await addCardState(deps(), wallet)).toBeNull();
      expect(await addCardState(deps(), flagged)).toBeNull();
      expect(await addCardState(deps(), carded)).toBeNull();
      await pg.query("update concierge.app_settings set value = '0' where key = 'connect_enabled'");
      expect(await addCardState(deps(), fresh)).toBe("paused");
      await pg.query("update concierge.app_settings set value = '1' where key = 'connect_enabled'");
      // Closed (production before switch-on): no prompt, so the screens stay as they were.
      await setOpen("0");
      expect(await addCardState(deps(), fresh)).toBeNull();
    } finally {
      await pg.query("update concierge.app_settings set value = '1' where key = 'connect_enabled'");
      await setOpen(openWas);
    }
  });

  it("AC-8: counts this buyer's approved card gifts still held, and nothing else", async () => {
    const u = await newUser();
    const other = await newUser();
    const r = await newRound(u);
    expect(await waitingCardGifts(admin!, u)).toBe(0);
    // newOrder writes no hold reason, which a held order must have: made as placing, then held.
    const held = async (userId: string, roundId: string, ideaId: string) => {
      const id = await newOrder(userId, roundId, ideaId, "placing", null);
      await pg.query("update concierge.orders set status = 'held', hold_reason = 'retry' where id = $1", [id]);
    };
    await held(u, r.roundId, r.ideaIds[0]);
    await held(u, r.roundId, r.ideaIds[1]);
    await newOrder(u, r.roundId, r.ideaIds[2], "placing", null);
    const w = await newRound(u);
    await pg.query(
      `insert into concierge.orders (user_id, round_id, idea_id, funding_mode, max_price_cents, fee_cents, ship_to, ship_city, ship_state, status, hold_reason)
       values ($1, $2, $3, 'zinc_wallet', 4500, 300, 'recipient', 'Dayton', 'OH', 'held', 'retry')`,
      [u, w.roundId, w.ideaIds[0]],
    );
    const o = await newRound(other);
    await held(other, o.roundId, o.ideaIds[0]);
    expect(await waitingCardGifts(admin!, u)).toBe(2);
  });

  it("AC-20: card.saved and card.removed carry our ids only", async () => {
    const u = await newUser();
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    try {
      await saveCard(u);
      expect(await removeCard(deps(), u)).toBe("ok");
      const events = log.mock.calls.map((c) => JSON.parse(String(c[0])) as Record<string, unknown>);
      const saved = events.find((e) => e.event === "card.saved")!;
      const removed = events.find((e) => e.event === "card.removed")!;
      // The user id, plus the round a visit started from (null from Settings): no card, customer or personal data.
      expect(saved).toEqual({ event: "card.saved", at: expect.any(String), user_id: u, round_id: null });
      expect(removed).toEqual({ event: "card.removed", at: expect.any(String), user_id: u });
    } finally {
      log.mockRestore();
    }
  });
});
