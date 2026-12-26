import type { SupabaseClient } from "@supabase/supabase-js";
import {
  addDays,
  dueGroupReveal,
  dueValentineReveal,
  type CalendarDate,
  type Database,
  type DueReveal,
  type RevealFacts,
  type RevealRules,
} from "@gifts-af/core";
import { errorFields, logEvent } from "@/lib/log";
import type { OutgoingEmail, SendResult } from "@/lib/resend";
import { revealEmail } from "./reveal-email";

// The daily reveal step (planning decision 73, T131): a week after a list owner's occasion, the
// gifts claimed for it move to the list's archive and the owner gets one email. The tick runs it
// as housekeeping; packages/core decides the dates and lists.make_reveal moves the gifts.

// Days turn over in Hawaii, the latest US time zone, so a claim made late on the day anywhere in
// the US counts for it. Hawaii keeps no daylight saving time, so the offset never changes.
const DAY_STARTS = "T00:00:00-10:00";
const HAWAII_OFFSET_MS = 10 * 60 * 60 * 1000;

type Db = SupabaseClient<Database>;
export type RevealContext = {
  today: CalendarDate;
  since: CalendarDate;
  rules: RevealRules;
  emailOn: boolean;
  send: (email: OutgoingEmail) => Promise<SendResult>;
  siteUrl: string;
};
export type ListToReveal = { id: string; ownerId: string; lastCutoff: CalendarDate | null };
type Counts = { reveals: number; gifts: number; emails: number };

/** The calendar day in Hawaii at `now`. */
export function hawaiiDay(now: Date): CalendarDate {
  return new Date(now.getTime() - HAWAII_OFFSET_MS).toISOString().slice(0, 10);
}

const dayStart = (d: CalendarDate) => `${d}${DAY_STARTS}`;

/** Every reveal due for one list today, then the email for each one that isn't late. */
export async function revealList(db: Db, list: ListToReveal, ctx: RevealContext): Promise<Counts> {
  const counts: Counts = { reveals: 0, gifts: 0, emails: 0 };
  const lists = db.schema("lists");

  const birthday = await db.from("account_birthdays").select("month, day, updated_at").eq("user_id", list.ownerId).maybeSingle();
  if (birthday.error) throw new Error(`Reading the birthday failed: ${birthday.error.message}`);
  const linked = await lists.rpc("linked_people", { p_list_id: list.id });
  if (linked.error) throw new Error(`Reading linked people failed: ${linked.error.message}`);
  const people = linked.data ?? [];
  const occasions = people.length
    ? await db.schema("concierge").rpc("occasions_for_people", { p_person_ids: people.map((p) => p.person_id) })
    : { data: [], error: null };
  if (occasions.error) throw new Error(`Reading occasions failed: ${occasions.error.message}`);

  const personOf = new Map(people.map((p) => [p.person_id, p]));
  // Only a friend the owner linked back can set an anniversary (planning decision 73).
  const anniversaries = (occasions.data ?? [])
    .filter((o) => o.kind === "anniversary" && personOf.get(o.person_id)?.linked_back && o.month && o.day)
    .map((o) => ({ month: o.month as number, day: o.day as number }));
  // Valentine's too, from friends linked back only.
  const valentineBuyers = [
    ...new Set(
      (occasions.data ?? [])
        .filter((o) => o.kind === "valentines_day" && personOf.get(o.person_id)?.linked_back)
        .map((o) => personOf.get(o.person_id)?.buyer_id),
    ),
  ].filter((id): id is string => Boolean(id));

  const make = async (kind: "group" | "valentines", due: DueReveal, after: string | null, only: string[] | null) => {
    const res = await lists.rpc("make_reveal", {
      p_list_id: list.id,
      p_kind: kind,
      p_first: due.first,
      p_cutoff: due.cutoff,
      p_after: after as string,
      p_before: dayStart(addDays(due.cutoff, 1)),
      p_occasions: due.occasions,
      p_late: due.late,
      p_only_claimers: only as string[],
      // The partner's claims since Christmas wait for a Valentine's Day soon after.
      ...(due.holdValentineClaimsFrom
        ? { p_hold_claimers: valentineBuyers, p_hold_after: dayStart(due.holdValentineClaimsFrom) }
        : {}),
    });
    if (res.error) throw new Error(`make_reveal failed: ${res.error.message}`);
    const out = res.data as { status: string; reveal_id?: string; gifts?: number };
    if (out.status !== "made" || !out.reveal_id) return;
    counts.reveals += 1;
    counts.gifts += out.gifts ?? 0;
    logEvent("list.reveal_made", { list_id: list.id, reveal_id: out.reveal_id, kind, gifts: out.gifts ?? 0, late: due.late,
      held: Boolean(due.holdValentineClaimsFrom) });
    if (!due.late && ctx.emailOn) await email(out.reveal_id, due);
  };

  const email = async (revealId: string, due: DueReveal) => {
    const claim = await lists.rpc("claim_reveal_email", { p_reveal_id: revealId });
    if (claim.error) throw new Error(`Claiming the email failed: ${claim.error.message}`);
    const to = (claim.data as { to?: string } | null)?.to;
    if (!to) return;
    // The email is claimed before it's sent and never retried: a lost email beats a second one,
    // and the pop-up on My list still greets the owner.
    let ok = false;
    try {
      ok = (await ctx.send({ to, ...revealEmail(due.occasions, ctx.siteUrl) })).ok;
    } catch {
      ok = false;
    }
    logEvent("list.reveal_email", { list_id: list.id, reveal_id: revealId, sent: ok });
    if (ok) counts.emails += 1;
  };

  // Each reveal moves the cutoff on, and none is due after today, so this ends.
  // When those friends made the claims still on the list: Valentine's counts only once one claimed.
  let valentineClaims: string[] = [];
  if (valentineBuyers.length > 0) {
    const claims = await lists
      .from("gift_claims")
      .select("claimed_at, list_items!inner(list_id)")
      .eq("list_items.list_id", list.id)
      .in("claimer_id", valentineBuyers);
    if (claims.error) throw new Error(`Reading the claims failed: ${claims.error.message}`);
    valentineClaims = claims.data.map((c) => hawaiiDay(new Date(c.claimed_at)));
  }
  const b = birthday.data;
  const facts: RevealFacts = {
    today: ctx.today,
    lastCutoff: list.lastCutoff,
    since: ctx.since,
    // When it was last saved, so an edit after the day can't reveal claims early.
    birthday: b ? { month: b.month, day: b.day, savedOn: hawaiiDay(new Date(b.updated_at)) } : null,
    anniversaries,
    valentines: valentineBuyers.length > 0,
    valentineClaims,
  };
  let lastCutoff = list.lastCutoff;
  for (;;) {
    const due = dueGroupReveal({ ...facts, lastCutoff }, ctx.rules);
    if (!due) break;
    await make("group", due, null, null);
    lastCutoff = due.cutoff;
  }

  if (valentineBuyers.length) {
    const due = dueValentineReveal(facts, ctx.rules);
    // The friends' claims from the day after the Christmas before it (planning decision 73).
    if (due) await make("valentines", due, dayStart(`${Number(due.cutoff.slice(0, 4)) - 1}-12-26`), valentineBuyers);
  }
  return counts;
}

const SETTINGS = [
  "list_reveal_enabled",
  "list_reveal_email_enabled",
  "list_reveal_delay_days",
  "list_reveal_join_days",
  "list_reveal_catch_up_days",
  "list_reveal_batch_max",
  "list_reveal_since",
] as const;
type Settings = Record<(typeof SETTINGS)[number], unknown>;

async function readSettings(db: Db): Promise<Settings | null> {
  const { data, error } = await db.schema("concierge").from("app_settings").select("key, value").in("key", [...SETTINGS]);
  if (error) return null;
  const out = Object.fromEntries((data ?? []).map((r) => [r.key, r.value])) as Partial<Settings>;
  return SETTINGS.every((k) => out[k] !== undefined && out[k] !== null) ? (out as Settings) : null;
}

/**
 * The tick's housekeeping step: every list with a live claim, up to list_reveal_batch_max, each
 * on its own so one list's failure never stops the rest. A setting that can't be read skips the
 * day (T23: no fallback in code).
 */
export async function runReveals(
  db: Db,
  deps: { now: Date; send: (email: OutgoingEmail) => Promise<SendResult>; siteUrl: string },
): Promise<Counts & { lists: number }> {
  const total = { lists: 0, reveals: 0, gifts: 0, emails: 0 };
  const s = await readSettings(db);
  if (!s) {
    logEvent("list.reveals_skipped", { status: "settings" });
    return total;
  }
  if (Number(s.list_reveal_enabled) !== 1) return total;

  // The lists revealed longest ago first, so the cap never skips the same ones every day.
  const rows = await db.schema("lists").rpc("lists_to_reveal", { p_limit: Number(s.list_reveal_batch_max) });
  if (rows.error) throw new Error(`Reading lists failed: ${rows.error.message}`);

  const ctx: RevealContext = {
    today: hawaiiDay(deps.now),
    since: String(s.list_reveal_since),
    rules: {
      delayDays: Number(s.list_reveal_delay_days),
      joinDays: Number(s.list_reveal_join_days),
      catchUpDays: Number(s.list_reveal_catch_up_days),
    },
    emailOn: Number(s.list_reveal_email_enabled) === 1,
    send: deps.send,
    siteUrl: deps.siteUrl,
  };
  for (const row of rows.data ?? []) {
    total.lists += 1;
    try {
      const c = await revealList(db, { id: row.id, ownerId: row.owner_id, lastCutoff: row.last_cutoff }, ctx);
      total.reveals += c.reveals;
      total.gifts += c.gifts;
      total.emails += c.emails;
    } catch (err) {
      logEvent("list.reveal_failed", { list_id: row.id, ...errorFields(err) });
    }
  }
  logEvent("list.reveals_run", total);
  return total;
}
