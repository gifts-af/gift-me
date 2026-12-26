// The daily reveal step against the real local database (E5): which reveals revealList makes on
// which days, what moves, and the one email each. Email is faked (we don't own Resend). Each test
// builds its own owner and list, and calls revealList on that list only, since the database is
// shared. Skipped when the local stack isn't running.
import { randomUUID } from "node:crypto";
import { createClient } from "@supabase/supabase-js";
import { Client } from "pg";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { Database } from "@gifts-af/core";
import type { OutgoingEmail } from "@/lib/resend";
import { LOCAL_DB, localStack } from "../../../test/local-db";
import { revealList, type RevealContext } from "../lib/reveals";

const logEvent = vi.hoisted(() => vi.fn());
vi.mock("@/lib/log", () => ({ logEvent, errorFields: (e: unknown) => ({ name: (e as Error)?.name ?? "Error" }) }));

const stack = await localStack({ api: true });
const dbUp = stack !== null;

const RULES = { delayDays: 7, joinDays: 60, catchUpDays: 14 };
// Every key a reveal event may carry (E6: ids and counts only).
const EVENT_KEYS = new Set(["list_id", "reveal_id", "kind", "gifts", "late", "held", "sent", "lists", "reveals", "emails", "name", "code", "status"]);

describe.skipIf(!dbUp)("revealList on local Supabase", () => {
  const s = stack?.supabase;
  const admin = (s ? createClient<Database>(s.url, s.serviceRoleKey, { auth: { persistSession: false, autoRefreshToken: false } }) : null)!;
  const pg = new Client({ connectionString: LOCAL_DB });
  const users: string[] = [];
  let sent: OutgoingEmail[] = [];
  let sendOk = true;
  let sendThrows = false;

  beforeAll(async () => {
    await pg.connect();
    await pg.query(`update concierge.app_settings set value = '1' where key = 'list_reveal_enabled'`);
  });
  afterAll(async () => {
    await pg.query(`update concierge.app_settings set value = '0' where key = 'list_reveal_enabled'`);
    for (const id of users) await admin.auth.admin.deleteUser(id);
    await pg.end();
  });
  beforeEach(() => {
    sent = [];
    sendOk = true;
    sendThrows = false;
    logEvent.mockReset();
  });

  const ctx = (today: string, since = "2026-12-01"): RevealContext => ({
    today,
    since,
    rules: RULES,
    emailOn: true,
    siteUrl: "https://giftsaf.test",
    send: async (e) => {
      sent.push(e);
      if (sendThrows) throw new Error("network down");
      return sendOk ? { ok: true, id: "e1" } : { ok: false, error: "Resend responded 500" };
    },
  });

  async function user(name: string): Promise<string> {
    const { data, error } = await admin.auth.admin.createUser({
      email: `reveal-${randomUUID()}@example.test`,
      email_confirm: true,
      user_metadata: { display_name: name },
    });
    if (error) throw error;
    users.push(data.user.id);
    return data.user.id;
  }

  /** `birthday` is saved at the start of 2026 unless `savedAt` says otherwise. */
  async function ownerList(birthday?: { month: number; day: number }, savedAt = "2026-01-01T00:00:00Z") {
    const owner = await user("Olive");
    const r = await pg.query(`insert into lists.lists (owner_id, title) values ($1, 'Mine') returning id, share_token`, [owner]);
    if (birthday) {
      await pg.query(`insert into public.account_birthdays (user_id, month, day, updated_at) values ($1, $2, $3, $4)`,
        [owner, birthday.month, birthday.day, savedAt]);
    }
    return { owner, listId: r.rows[0].id as string, token: r.rows[0].share_token as string };
  }

  async function claimed(listId: string, name: string, claimedAt: string, claimer: string | null = null) {
    const id = randomUUID();
    await pg.query(`insert into lists.list_items (id, list_id, position, name, price_cents) values ($1, $2, 0, $3, 1000)`, [id, listId, name]);
    await pg.query(`insert into lists.gift_claims (item_id, claimer_id, claimer_name, claimed_at) values ($1, $2, 'Sam', $3)`, [id, claimer, claimedAt]);
    return id;
  }

  /** A friend who added the owner as a person, linked to the list, with these occasions on. */
  async function friend(list: { listId: string; token: string; owner: string }, occasions: { kind: string; month?: number; day?: number }[], linkBack = false) {
    const buyer = await user("Bea");
    const p = await pg.query(`insert into public.people (user_id, name, relationship) values ($1, 'Olive', 'partner') returning id`, [buyer]);
    const personId = p.rows[0].id as string;
    await pg.query(`insert into lists.person_links (person_id, buyer_id, list_id, share_token) values ($1, $2, $3, $4)`, [personId, buyer, list.listId, list.token]);
    for (const o of occasions) {
      await pg.query(`insert into concierge.occasions (user_id, person_id, kind, month, day) values ($1, $2, $3, $4, $5)`,
        [buyer, personId, o.kind, o.month ?? null, o.day ?? null]);
    }
    if (linkBack) {
      const bl = await pg.query(`insert into lists.lists (owner_id, title) values ($1, 'Bea''s') returning id, share_token`, [buyer]);
      const op = await pg.query(`insert into public.people (user_id, name, relationship) values ($1, 'Bea', 'partner') returning id`, [list.owner]);
      await pg.query(`insert into lists.person_links (person_id, buyer_id, list_id, share_token) values ($1, $2, $3, $4)`,
        [op.rows[0].id, list.owner, bl.rows[0].id, bl.rows[0].share_token]);
    }
    return buyer;
  }

  const listRow = async (listId: string) => {
    const r = await pg.query(`select id, owner_id, last_cutoff::text from lists.lists where id = $1`, [listId]);
    return { id: r.rows[0].id as string, ownerId: r.rows[0].owner_id as string, lastCutoff: r.rows[0].last_cutoff as string | null };
  };
  const run = async (listId: string, today: string, since?: string) => revealList(admin, await listRow(listId), ctx(today, since));
  const reveals = async (listId: string) =>
    (await pg.query(`select kind, cutoff::text, occasions, late from lists.reveals where list_id = $1 order by cutoff, kind`, [listId])).rows;
  const live = async (id: string) => (await pg.query(`select 1 from lists.list_items where id = $1`, [id])).rowCount === 1;

  it("AC-1, AC-9: reveals Christmas on Jan 1 and sends one email with no names", async () => {
    const l = await ownerList();
    const scarf = await claimed(l.listId, "Wool scarf", "2026-12-10T12:00:00Z");
    expect(await run(l.listId, "2026-12-31")).toMatchObject({ reveals: 0 });
    expect(await run(l.listId, "2027-01-01")).toMatchObject({ reveals: 1, gifts: 1, emails: 1 });
    expect(await reveals(l.listId)).toEqual([{ kind: "group", cutoff: "2026-12-25", occasions: ["christmas"], late: false }]);
    expect(await live(scarf)).toBe(false);
    expect(sent).toHaveLength(1);
    expect(sent[0].subject).toBe("Hope you had a great Christmas!");
    expect(`${sent[0].text}${sent[0].html}`).not.toMatch(/Wool scarf|Sam/);
    expect(`${sent[0].text}`).toContain("https://giftsaf.test/lists");
  });

  it("AC-8: a second run the same day sends nothing more", async () => {
    const l = await ownerList();
    await claimed(l.listId, "Mug", "2026-12-10T12:00:00Z");
    await run(l.listId, "2027-01-01");
    expect(await run(l.listId, "2027-01-01")).toMatchObject({ reveals: 0, emails: 0 });
    expect(sent).toHaveLength(1);
  });

  it("AC-3: Christmas waits for a Jan 14 birthday", async () => {
    const l = await ownerList({ month: 1, day: 14 });
    await claimed(l.listId, "A", "2026-12-10T12:00:00Z");
    await claimed(l.listId, "B", "2027-01-10T12:00:00Z");
    expect(await run(l.listId, "2027-01-01")).toMatchObject({ reveals: 0 });
    expect(await run(l.listId, "2027-01-21")).toMatchObject({ reveals: 1, gifts: 2 });
    expect(sent[0].subject).toBe("Hope you had a great Christmas and birthday!");
  });

  it("AC-4, AC-5: a Dec 1 birthday waits for Christmas; a later claim stays", async () => {
    const l = await ownerList({ month: 12, day: 1 });
    await claimed(l.listId, "A", "2026-11-20T12:00:00Z");
    await claimed(l.listId, "B", "2026-12-20T12:00:00Z");
    const late = await claimed(l.listId, "C", "2026-12-27T12:00:00Z");
    expect(await run(l.listId, "2026-12-08")).toMatchObject({ reveals: 0 });
    expect(await run(l.listId, "2027-01-01")).toMatchObject({ reveals: 1, gifts: 2 });
    expect((await reveals(l.listId))[0].occasions).toEqual(["birthday", "christmas"]);
    expect(await live(late)).toBe(true);
  });

  it("a claim late on Christmas Day in Hawaii still counts", async () => {
    const l = await ownerList();
    // 11:30pm Dec 25 in Honolulu is 09:30 on Dec 26 UTC.
    const lastMinute = await claimed(l.listId, "A", "2026-12-26T09:30:00Z");
    await run(l.listId, "2027-01-01");
    expect(await live(lastMinute)).toBe(false);
  });

  it("AC-6, AC-6b: Valentine's reveals only the friend's claims since Christmas", async () => {
    const l = await ownerList();
    const bea = await friend(l, [{ kind: "valentines_day" }], true);
    const early = await claimed(l.listId, "Early", "2026-12-20T12:00:00Z", bea);
    const rose = await claimed(l.listId, "Rose", "2027-01-20T12:00:00Z", bea);
    const sister = await claimed(l.listId, "Sister", "2027-01-25T12:00:00Z");
    await run(l.listId, "2027-01-01");
    expect(await live(early)).toBe(false);
    expect(await run(l.listId, "2027-02-21")).toMatchObject({ reveals: 1, gifts: 1 });
    expect(await live(rose)).toBe(false);
    expect(await live(sister)).toBe(true);
    expect(sent.at(-1)?.subject).toBe("Hope you had a great Valentine's Day!");
  });

  it("no Valentine's reveal from a friend the owner hasn't linked back", async () => {
    const l = await ownerList();
    const stranger = await friend(l, [{ kind: "valentines_day" }]);
    const rose = await claimed(l.listId, "Rose", "2027-01-20T12:00:00Z", stranger);
    expect(await run(l.listId, "2027-02-21")).toMatchObject({ reveals: 0 });
    expect(await live(rose)).toBe(true);
  });

  it("Valentine's Day waits for a March 1 birthday, then both are revealed together", async () => {
    const l = await ownerList({ month: 3, day: 1 });
    const bea = await friend(l, [{ kind: "valentines_day" }], true);
    await run(l.listId, "2027-01-01");
    const rose = await claimed(l.listId, "Rose", "2027-02-10T12:00:00Z", bea);
    expect(await run(l.listId, "2027-02-21")).toMatchObject({ reveals: 0 });
    expect(await live(rose)).toBe(true);
    expect(await run(l.listId, "2027-03-08")).toMatchObject({ reveals: 1, gifts: 1 });
    expect(sent.at(-1)?.subject).toBe("Hope you had a great Valentine's Day and birthday!");
  });

  it("a partner who claimed nothing doesn't put Valentine's Day in the birthday email", async () => {
    const l = await ownerList({ month: 3, day: 1 });
    await friend(l, [{ kind: "valentines_day" }], true);
    await run(l.listId, "2027-01-01");
    await claimed(l.listId, "Mug", "2027-02-20T12:00:00Z");
    expect(await run(l.listId, "2027-03-08")).toMatchObject({ reveals: 1, gifts: 1 });
    expect(sent.at(-1)?.subject).toBe("Hope you had a great birthday!");
  });

  it("a Feb 1 birthday reveal holds back only the partner's claims since Christmas, until Valentine's", async () => {
    const l = await ownerList({ month: 2, day: 1 });
    const bea = await friend(l, [{ kind: "valentines_day" }], true);
    const christmas = await claimed(l.listId, "Scarf", "2026-12-20T12:00:00Z", bea);
    const january = await claimed(l.listId, "Rose", "2027-01-20T12:00:00Z", bea);
    const sister = await claimed(l.listId, "Mug", "2027-01-21T12:00:00Z");
    expect(await run(l.listId, "2027-02-08")).toMatchObject({ reveals: 1, gifts: 2 });
    expect(await live(christmas)).toBe(false);
    expect(await live(sister)).toBe(false);
    expect(await live(january)).toBe(true);
    expect(await run(l.listId, "2027-02-21")).toMatchObject({ reveals: 1, gifts: 1 });
    expect(await live(january)).toBe(false);
  });

  it("a birthday saved after its date doesn't reveal claims early", async () => {
    // Saved Oct 5 for October 1: past, so this year's doesn't count. Run as of Oct 8.
    const l = await ownerList({ month: 10, day: 1 }, "2026-10-05T20:00:00Z");
    const early = await claimed(l.listId, "A", "2026-09-20T12:00:00Z");
    expect(await run(l.listId, "2026-10-08", "2026-09-01")).toMatchObject({ reveals: 0 });
    expect(await live(early)).toBe(true);
  });

  it("AC-7: no Valentine's reveal when the friend claimed nothing", async () => {
    const l = await ownerList();
    await friend(l, [{ kind: "valentines_day" }], true);
    await claimed(l.listId, "Sister", "2027-01-25T12:00:00Z");
    expect(await run(l.listId, "2027-02-21")).toMatchObject({ reveals: 0 });
  });

  it("an anniversary holds a reveal back only from a friend linked back", async () => {
    const stranger = await ownerList();
    await friend(stranger, [{ kind: "anniversary", month: 12, day: 30 }]);
    await claimed(stranger.listId, "A", "2026-12-10T12:00:00Z");
    expect(await run(stranger.listId, "2027-01-01")).toMatchObject({ reveals: 1 });

    const partner = await ownerList();
    await friend(partner, [{ kind: "anniversary", month: 12, day: 30 }], true);
    await claimed(partner.listId, "A", "2026-12-10T12:00:00Z");
    expect(await run(partner.listId, "2027-01-01")).toMatchObject({ reveals: 0 });
    expect(await run(partner.listId, "2027-01-06")).toMatchObject({ reveals: 1 });
    expect((await reveals(partner.listId))[0].occasions).toEqual(["christmas", "anniversary"]);
  });

  it("AC-16: a late reveal archives without an email", async () => {
    const l = await ownerList();
    const a = await claimed(l.listId, "A", "2026-12-10T12:00:00Z");
    expect(await run(l.listId, "2027-01-20")).toMatchObject({ reveals: 1, emails: 0 });
    expect(await live(a)).toBe(false);
    expect((await reveals(l.listId))[0].late).toBe(true);
    expect(sent).toHaveLength(0);
  });

  it("AC-18: an email that throws is logged as not sent, and the reveal stands", async () => {
    sendThrows = true;
    const l = await ownerList({ month: 1, day: 30 });
    await claimed(l.listId, "A", "2026-12-10T12:00:00Z");
    await claimed(l.listId, "B", "2027-01-20T12:00:00Z");
    // Christmas joins the Jan 30 birthday: one reveal on Feb 6.
    expect(await run(l.listId, "2027-02-06")).toMatchObject({ reveals: 1, emails: 0 });
    expect(logEvent).toHaveBeenCalledWith("list.reveal_email", expect.objectContaining({ list_id: l.listId, sent: false }));
    expect(logEvent).not.toHaveBeenCalledWith("list.reveal_failed", expect.anything());
  });

  it("AC-18, AC-19: a failed email leaves the reveal standing, logged with ids only", async () => {
    sendOk = false;
    const l = await ownerList();
    await claimed(l.listId, "A", "2026-12-10T12:00:00Z");
    expect(await run(l.listId, "2027-01-01")).toMatchObject({ reveals: 1, emails: 0 });
    expect(await reveals(l.listId)).toHaveLength(1);
    expect(logEvent).toHaveBeenCalledWith("list.reveal_email", expect.objectContaining({ list_id: l.listId, sent: false }));
    for (const [, fields] of logEvent.mock.calls) {
      for (const key of Object.keys(fields as object)) expect(EVENT_KEYS).toContain(key);
    }
  });
});
