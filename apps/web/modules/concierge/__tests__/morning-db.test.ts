// One email a morning (T129) against the real local database (E5): the hold columns on
// round_sends, the claim, release_held_send, and the reads the rest of the round engine makes of
// the notifications rows. Only email and the queue are faked; every job builds its own Supabase
// client, so the database sees separate, concurrent requests. Skipped when the local stack isn't running.
import { randomUUID } from "node:crypto";
import { createClient } from "@supabase/supabase-js";
import { Client } from "pg";
import { addDays, type CalendarDate, type Database, type StepKey } from "@gifts-af/core";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { LOCAL_DB, localStack } from "../../../test/local-db";
import type { Channel, ChannelResult } from "../notify/channels";
import { createSupabaseNotifyStore } from "../notify/store";
import { advanceRound, type EngineDeps } from "../rounds/engine";
import type { QueuedJob } from "../rounds/fanout";
import { holdItem, runMorningMessage, type HeldStep } from "../rounds/morning";
import { createSupabaseMorningStore } from "../rounds/morning-store";
import { createSupabaseRoundStore } from "../rounds/store";

vi.mock("server-only", () => ({}));

const stack = await localStack({ api: true });
const local = stack?.supabase ?? null;
const BASE = "https://giftsaf.test";

describe.skipIf(!stack)("one email a morning (real local database; T129)", () => {
  let pg: Client;
  const users: string[] = [];
  let today: CalendarDate;
  const before = new Map<string, string>();
  const SAVED = ["morning_email_enabled", "morning_email_wait_minutes", "round_engine_enabled"];
  let sent: { to: string; subject: string; idempotencyKey?: string }[] = [];
  let answers: ChannelResult[] = [];

  beforeAll(async () => {
    pg = new Client({ connectionString: LOCAL_DB });
    await pg.connect();
    today = (await pg.query("select current_date::text as d")).rows[0].d;
    for (const key of SAVED) before.set(key, (await pg.query("select value from concierge.app_settings where key = $1", [key])).rows[0].value);
  });
  afterAll(async () => {
    for (const [key, value] of before) await pg.query("update concierge.app_settings set value = $2 where key = $1", [key, value]);
    if (users.length) await pg.query("delete from auth.users where id = any($1::uuid[])", [users]);
    await pg.end();
  });
  beforeEach(async () => {
    sent = [];
    answers = [];
    await pg.query("update concierge.app_settings set value = '1' where key in ('morning_email_enabled', 'round_engine_enabled')");
    await pg.query("update concierge.app_settings set value = '15' where key = 'morning_email_wait_minutes'");
  });

  const client = () => createClient<Database>(local!.url, local!.serviceRoleKey, { auth: { persistSession: false } });
  const channel: Channel = {
    name: "email",
    send: async (email) => {
      sent.push({ to: email.to, subject: email.subject, idempotencyKey: email.idempotencyKey });
      return answers.shift() ?? { ok: true as const, id: `msg-${randomUUID()}` };
    },
  };
  const now = () => new Date();

  /** A morning job's deps, on a client of its own, as the job route wires them. */
  function jobDeps() {
    const db = client();
    const at = now();
    return {
      store: createSupabaseRoundStore(db),
      morning: createSupabaseMorningStore(db),
      notify: { store: createSupabaseNotifyStore(db), channels: [channel], baseUrl: BASE, now: at },
      now: at,
    };
  }

  async function newUser(): Promise<string> {
    const userId = randomUUID();
    users.push(userId);
    await pg.query(
      `insert into auth.users (id, instance_id, aud, role, email, raw_user_meta_data, created_at, updated_at)
       values ($1, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', $2, '{}', now(), now())`,
      [userId, `morning-${userId}@example.com`],
    );
    return userId;
  }

  async function newRound(userId: string, status = "awaiting_approval", name = "Jimmy", headsUpOn: CalendarDate | null = null): Promise<string> {
    const person = await pg.query("insert into public.people (user_id, name, relationship) values ($1, $2, 'friend') returning id", [userId, name]);
    const personId = person.rows[0].id;
    const occasion = await pg.query("insert into concierge.occasions (user_id, person_id, kind) values ($1, $2, 'christmas') returning id", [userId, personId]);
    const round = await pg.query(
      `insert into concierge.gift_rounds (user_id, person_id, occasion_id, occasion_year, occasion_date, ship_by_deadline, budget_cents, status, next_action_at, heads_up_on)
       values ($1, $2, $3, 2030, $4, $5, 5000, $6, now() + interval '3 days', $7) returning id`,
      [userId, personId, occasion.rows[0].id, addDays(today, 20), addDays(today, 14), status, headsUpOn],
    );
    const roundId = round.rows[0].id;
    if (status === "awaiting_approval") {
      await pg.query(
        `insert into concierge.gift_ideas (user_id, round_id, person_id, title, retailer, retailer_product_id, price_cents, est_total_cents,
                                           handling_days_max, delivery_days_min, delivery_days_max, rank, status)
         values ($1, $2, $3, 'Lego set', 'amazon', $4, 4000, 4500, 2, 3, 5, 1, 'proposed')`,
        [userId, roundId, personId, `MORNING-${roundId}`],
      );
    }
    return roundId;
  }

  /** What trySend does in a round job: record the key, then hold it. Returns the queued jobs. */
  async function holdStep(userId: string, roundId: string, step: HeldStep): Promise<QueuedJob[]> {
    const db = client();
    const jobs: QueuedJob[] = [];
    expect(await createSupabaseRoundStore(db).recordSend(roundId, userId, step)).toBe(true);
    const held = await holdItem(
      { userId, roundId, step },
      {
        morning: createSupabaseMorningStore(db),
        setting: (k) => createSupabaseRoundStore(db).setting(k),
        sendJobs: async (js) => (jobs.push(...js), { sent: js.length, failed: 0 }),
        now: now(),
        testClock: false,
      },
    );
    expect(held).toBe(true);
    return jobs;
  }

  const rows = async (userId: string) =>
    (await pg.query("select round_id, step, held_at, held_batch from concierge.round_sends where user_id = $1 order by step, round_id", [userId])).rows;

  it("emailRound reads a round without claiming it, and null for a missing id", async () => {
    const userId = await newUser();
    const roundId = await newRound(userId);
    const store = createSupabaseRoundStore(client());
    const round = await store.emailRound(roundId);
    expect(round).toEqual({
      id: roundId,
      userId,
      status: "awaiting_approval",
      shipByDeadline: addDays(today, 14),
      late: false,
      attentionReason: null,
    });
    const row = await pg.query("select locked_until, attempts from concierge.gift_rounds where id = $1", [roundId]);
    expect(row.rows[0]).toEqual({ locked_until: null, attempts: 0 });
    expect(await store.emailRound(randomUUID())).toBeNull();
  });

  it("three round jobs for one buyer hold three rows; the first job sends all three, the others find nothing; the round_sends keys stay (AC-5)", async () => {
    const userId = await newUser();
    const a = await newRound(userId, "awaiting_approval", "Jimmy");
    const b = await newRound(userId, "skipped", "Katie");
    const c = await newRound(userId, "skipped", "Callie");
    const jobs = [...(await holdStep(userId, a, "reminder_1")), ...(await holdStep(userId, b, "skipped")), ...(await holdStep(userId, c, "skipped"))];
    expect(jobs).toHaveLength(3);
    expect(new Set(jobs.map((j) => j.idempotencyKey)).size).toBe(3);
    const results = [];
    for (let i = 0; i < jobs.length; i++) results.push(await runMorningMessage({ kind: "morning", userId }, jobDeps()));
    expect(results).toEqual(["advanced", "busy", "busy"]);
    expect(sent.map((s) => s.subject)).toEqual(["Pick Jimmy's Christmas gift, and no gift for 2 others"]);
    const after = await rows(userId);
    expect(after.map((r) => r.step).sort()).toEqual(["reminder_1", "skipped", "skipped"]);
    expect(after.every((r) => r.held_at === null && r.held_batch !== null)).toBe(true);
  });

  it("two morning jobs for one buyer at once: one email, every row claimed once", async () => {
    const userId = await newUser();
    const ids = [await newRound(userId, "skipped", "Katie"), await newRound(userId, "skipped", "Callie"), await newRound(userId, "skipped", "Mom")];
    for (const id of ids) await holdStep(userId, id, "skipped");
    const results = await Promise.all([runMorningMessage({ kind: "morning", userId }, jobDeps()), runMorningMessage({ kind: "morning", userId }, jobDeps())]);
    expect(results.sort()).toEqual(["advanced", "busy"]);
    expect(sent).toHaveLength(1);
    const batches = new Set((await rows(userId)).map((r) => r.held_batch));
    expect(batches.size).toBe(1);
  });

  it("a step held while a job is claiming lands in that batch or stays held for its own job, never neither (AC-9)", async () => {
    const userId = await newUser();
    const ids: string[] = [];
    for (let i = 0; i < 20; i++) ids.push(await newRound(userId, "skipped", `P${i}`));
    const db = client();
    const morning = createSupabaseMorningStore(db);
    const store = createSupabaseRoundStore(db);
    const batches: string[] = [];
    await Promise.all(
      ids.flatMap((id) => [
        (async () => {
          await store.recordSend(id, userId, "skipped");
          await morning.hold(id, "skipped");
        })(),
        (async () => {
          const batch = randomUUID();
          batches.push(batch);
          await createSupabaseMorningStore(client()).claim(userId, batch);
        })(),
      ]),
    );
    const after = await rows(userId);
    expect(after).toHaveLength(20);
    for (const r of after) {
      // Claimed by one of the jobs, or still held and unclaimed for the job its hold queued.
      if (r.held_batch !== null) expect(batches).toContain(r.held_batch);
      else expect(r.held_at).not.toBeNull();
    }
    // A job for the leftovers sends them.
    const left = after.filter((r) => r.held_batch === null).length;
    if (left > 0) {
      expect(await runMorningMessage({ kind: "morning", userId }, jobDeps())).toBe("advanced");
      expect((await rows(userId)).every((r) => r.held_batch !== null)).toBe(true);
    }
  });

  it("the buyer rejects the ideas during the wait: the renamed heads_up@1 row is dropped, its hold cleared, nothing sent", async () => {
    const userId = await newUser();
    const roundId = await newRound(userId);
    await holdStep(userId, roundId, "heads_up");
    // reject_round_ideas renames what was sent; the pgTAP test shows the hold stays on the row.
    await pg.query("update concierge.round_sends set step = 'heads_up@1' where round_id = $1 and step = 'heads_up'", [roundId]);
    expect(await runMorningMessage({ kind: "morning", userId }, jobDeps())).toBe("advanced");
    expect(sent).toEqual([]);
    expect(await rows(userId)).toEqual([expect.objectContaining({ step: "heads_up@1", held_at: null })]);
  });

  it("a rename after the claim (rejected mid-send) is still finished, so it doesn't stay held", async () => {
    const userId = await newUser();
    const roundId = await newRound(userId);
    await holdStep(userId, roundId, "heads_up");
    const morning = createSupabaseMorningStore(client());
    const batch = randomUUID();
    const [key] = await morning.claim(userId, batch);
    await pg.query("update concierge.round_sends set step = 'heads_up@1' where round_id = $1 and step = 'heads_up'", [roundId]);
    await morning.finish(batch, [key]);
    expect(await rows(userId)).toEqual([expect.objectContaining({ step: "heads_up@1", held_at: null })]);
  });

  it("the buyer approves during the wait: the reminder is dropped", async () => {
    const userId = await newUser();
    const roundId = await newRound(userId);
    await holdStep(userId, roundId, "reminder_1");
    await pg.query("update concierge.gift_rounds set status = 'ordered' where id = $1", [roundId]);
    await runMorningMessage({ kind: "morning", userId }, jobDeps());
    expect(sent).toEqual([]);
    expect(await rows(userId)).toEqual([expect.objectContaining({ step: "reminder_1", held_at: null })]);
  });

  it("a step forgotten and recorded again holds again with a new key and is sent once", async () => {
    const userId = await newUser();
    const roundId = await newRound(userId);
    const [first] = await holdStep(userId, roundId, "reminder_1");
    await createSupabaseRoundStore(client()).forgetSend(roundId, "reminder_1");
    await new Promise((r) => setTimeout(r, 5));
    const [second] = await holdStep(userId, roundId, "reminder_1");
    expect(second.idempotencyKey).not.toBe(first.idempotencyKey);
    expect(await runMorningMessage({ kind: "morning", userId }, jobDeps())).toBe("advanced");
    expect(await runMorningMessage({ kind: "morning", userId }, jobDeps())).toBe("busy");
    expect(sent.map((s) => s.subject)).toEqual([expect.stringMatching(/^Reminder: Jimmy's Christmas/)]);
  });

  it("a refused fallback forgets the key and the next tick sends it", async () => {
    const userId = await newUser();
    // Heads-up five days ago, so reminder 1 is due today.
    const a = await newRound(userId, "awaiting_approval", "Jimmy", addDays(today, -5));
    const b = await newRound(userId, "skipped", "Katie");
    await holdStep(userId, a, "reminder_1");
    await holdStep(userId, b, "skipped");
    const refused: ChannelResult = { ok: false, error: "Resend responded 422" };
    answers = [refused, refused, { ok: true, id: "msg-skip" }];
    expect(await runMorningMessage({ kind: "morning", userId }, jobDeps())).toBe("failed");
    expect((await rows(userId)).map((r) => r.step)).toEqual(["skipped"]);
    const due = await pg.query("select next_action_at <= now() as due from concierge.gift_rounds where id = $1", [a]);
    expect(due.rows[0].due).toBe(true);

    // The next look at the round, the usual way (no hold): the reminder goes on its own.
    const db = client();
    const at = now();
    const deps: EngineDeps = {
      store: createSupabaseRoundStore(db),
      notify: { store: createSupabaseNotifyStore(db), channels: [channel], baseUrl: BASE, now: at },
      now: at,
      generateIdeas: async () => ({ status: "off" }),
      zinc: null,
    };
    expect(await advanceRound(a, deps)).toBe("advanced");
    expect(sent.at(-1)!.subject).toMatch(/^Reminder: Jimmy's Christmas/);
    expect((await rows(userId)).map((r) => r.step).sort()).toEqual(["reminder_1", "skipped"]);
  });

  it("after a combined send, lateEmailSent, readWaiting and the Gifts in progress reader see each round's row (AC-6)", async () => {
    const userId = await newUser();
    const a = await newRound(userId, "generating", "Jimmy");
    const b = await newRound(userId, "skipped", "Katie");
    await holdStep(userId, a, "no_ideas");
    await holdStep(userId, b, "skipped");
    expect(await runMorningMessage({ kind: "morning", userId }, jobDeps())).toBe("advanced");
    const n = await pg.query(
      "select round_id, kind, provider_message_id from concierge.notifications where user_id = $1 and channel = 'email' and sent_at is not null and error is null order by kind",
      [userId],
    );
    expect(n.rows.map((r) => [r.round_id, r.kind])).toEqual([
      [a, "no_ideas"],
      [b, "skipped"],
    ]);
    expect(new Set(n.rows.map((r) => r.provider_message_id)).size).toBe(1);
    // The too-late key recorded before that email: the close reads the no_ideas row as told.
    await pg.query("insert into concierge.round_sends (round_id, user_id, step, created_at) values ($1, $2, 'no_ideas_late', now() - interval '1 hour')", [a, userId]);
    expect(await createSupabaseRoundStore(client()).lateEmailSent(a)).toBe(true);
  });

  it("heldLongerThan counts rows held past the threshold only", async () => {
    const userId = await newUser();
    const a = await newRound(userId, "skipped", "Katie");
    const b = await newRound(userId, "skipped", "Callie");
    const morning = createSupabaseMorningStore(client());
    const base = await morning.heldLongerThan(60);
    await holdStep(userId, a, "skipped");
    await holdStep(userId, b, "skipped");
    await pg.query("update concierge.round_sends set held_at = now() - interval '2 hours' where round_id = $1", [a]);
    expect(await morning.heldLongerThan(60)).toBe(base + 1);
    await runMorningMessage({ kind: "morning", userId }, jobDeps());
  });

  it("release_held_send forgets only its own batch's row", async () => {
    const userId = await newUser();
    const a = await newRound(userId, "skipped", "Katie");
    await holdStep(userId, a, "skipped");
    const morning = createSupabaseMorningStore(client());
    const [held] = await morning.claim(userId, randomUUID());
    expect(await morning.release(a, held.step as StepKey, randomUUID())).toBe(false);
    expect(await rows(userId)).toHaveLength(1);
  });
});
