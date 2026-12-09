// One email a morning (T129) against the real local database (E5): the hold columns on
// round_sends, the claim, release_held_send, and the reads the rest of the round engine makes of
// the notifications rows. Only email and the queue are faked. Skipped when the local stack isn't running.
import { randomUUID } from "node:crypto";
import { createClient } from "@supabase/supabase-js";
import { Client } from "pg";
import { addDays, type CalendarDate, type Database } from "@gifts-af/core";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { LOCAL_DB, localStack } from "../../../test/local-db";
import { createSupabaseRoundStore } from "../rounds/store";

vi.mock("server-only", () => ({}));

const stack = await localStack({ api: true });
const local = stack?.supabase ?? null;

describe.skipIf(!stack)("one email a morning (real local database; T129)", () => {
  let pg: Client;
  const users: string[] = [];
  let today: CalendarDate;

  beforeAll(async () => {
    pg = new Client({ connectionString: LOCAL_DB });
    await pg.connect();
    today = (await pg.query("select current_date::text as d")).rows[0].d;
  });
  afterAll(async () => {
    if (users.length) await pg.query("delete from auth.users where id = any($1::uuid[])", [users]);
    await pg.end();
  });

  const client = () => createClient<Database>(local!.url, local!.serviceRoleKey, { auth: { persistSession: false } });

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

  async function newRound(userId: string, status = "awaiting_approval", name = "Jimmy"): Promise<string> {
    const person = await pg.query("insert into public.people (user_id, name, relationship) values ($1, $2, 'friend') returning id", [userId, name]);
    const occasion = await pg.query("insert into concierge.occasions (user_id, person_id, kind) values ($1, $2, 'christmas') returning id", [
      userId,
      person.rows[0].id,
    ]);
    const round = await pg.query(
      `insert into concierge.gift_rounds (user_id, person_id, occasion_id, occasion_year, occasion_date, ship_by_deadline, budget_cents, status, next_action_at)
       values ($1, $2, $3, 2030, $4, $5, 5000, $6, now() + interval '3 days') returning id`,
      [userId, person.rows[0].id, occasion.rows[0].id, addDays(today, 20), addDays(today, 14), status],
    );
    return round.rows[0].id;
  }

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
});
