import { randomUUID } from "node:crypto";
import type { StepKey } from "@gifts-af/core";
import { errorFields, logEvent } from "@/lib/log";
import { notify, notifyCombined, type CombinedPart, type NotifyDeps, type NotifyInput } from "../notify/notify";
import { renderMorning, TEMPLATES, type MorningPart, type NotificationKind, type RenderedEmail } from "../notify/templates";
import { buildEmail } from "./emails";
import type { JobResult } from "./engine";
import { morningJob, type MorningMessage, type SendJobs } from "./fanout";
import type { HeldSend, MorningStore } from "./morning-store";
import type { ClaimedRound, EmailRound, RoundContext, RoundStore } from "./store";
import type { Extra } from "./steps";

// One email a morning (T129). A round job's reminders and plain skips wait on their round_sends
// row, and a delayed `morning` job sends each buyer one email. Only a round job holds: the inline
// tick, advanceRound and buyer jobs send at once, as before. Emails from the deadline close, the
// money path and the too-late email (T68) are never held: the round isn't closed until the email
// that decides what the buyer hears has gone.

/** The round steps whose email can wait for the morning email. */
export type HeldStep = "heads_up" | "reminder_1" | "reminder_2" | "final_notice" | "no_ideas" | "no_ideas_again" | "skipped";

const HELD: readonly StepKey[] = ["heads_up", "reminder_1", "reminder_2", "final_notice", "no_ideas", "no_ideas_again"];

/** Whether this step's email may wait. A skip only when nobody chose a gift (no held gift, nothing partly bought). */
export function heldStep(step: StepKey, round: Pick<ClaimedRound, "status">, extra: Extra): step is HeldStep {
  if (step === "skipped") return !extra.partial && round.status !== "needs_attention";
  return HELD.includes(step);
}

/** Holds a step's email; true when it waits for the morning job, false to send it now. Bound by the job route (E3). */
export type HoldEmail = (item: { userId: string; roundId: string; step: HeldStep }) => Promise<boolean>;

export type HoldDeps = { morning: MorningStore; setting: (key: string) => Promise<number>; sendJobs: SendJobs; now: Date; testClock: boolean };

/**
 * Marks the step's fresh round_sends row held and queues the morning job for after the wait.
 * False (send it now, as before) when the switch is off or unreadable, the row is gone, or the job
 * couldn't be queued and the hold was taken back. Never throws.
 */
export async function holdItem(item: Parameters<HoldEmail>[0], deps: HoldDeps): Promise<boolean> {
  const ids = { round_id: item.roundId, user_id: item.userId, step: item.step };
  let waitMinutes: number;
  try {
    if ((await deps.setting("morning_email_enabled")) !== 1) return false;
    waitMinutes = await deps.setting("morning_email_wait_minutes");
  } catch {
    return false;
  }
  let heldAt: string | null;
  try {
    heldAt = await deps.morning.hold(item.roundId, item.step);
  } catch (err) {
    logEvent("morning.hold_failed", { ...ids, ...errorFields(err) });
    return false;
  }
  if (heldAt === null) return false;

  const delaySeconds = waitMinutes * 60;
  // A test clock stamps the job with the time it runs, as the "ordered" job does.
  const at = deps.testClock ? new Date(deps.now.getTime() + delaySeconds * 1000).toISOString() : undefined;
  let queued = false;
  try {
    queued = (await deps.sendJobs([morningJob(item.userId, item.roundId, item.step, heldAt, delaySeconds, at)])).failed === 0;
  } catch {
    queued = false;
  }
  if (!queued) {
    try {
      // Taken back: send now. Already claimed by another buyer job: it goes in that email.
      if (!(await deps.morning.unhold(item.roundId, item.step, heldAt))) return true;
    } catch (err) {
      // Neither taken back nor queued: it stays held, and the tick's stuck check alerts on it.
      logEvent("morning.queue_failed", { ...ids, ...errorFields(err), alert: true });
      return true;
    }
    logEvent("morning.queue_failed", ids);
    return false;
  }
  logEvent("morning.held", ids);
  return true;
}

// ─── The morning job ────────────────────────────────────────────────────────

export type MorningJobDeps = { store: RoundStore; morning: MorningStore; notify: NotifyDeps; now: Date; newId?: () => string };

type Item = { key: HeldSend; input: NotifyInput<NotificationKind> };

const PICKS: readonly StepKey[] = ["final_notice", "reminder_2", "reminder_1", "heads_up"];
const NO_IDEAS: readonly StepKey[] = ["no_ideas", "no_ideas_again"];
/** Picks first, the most urgent first; then no ideas; then plain skips. */
const rank = (step: StepKey) => (PICKS.includes(step) ? PICKS.indexOf(step) : NO_IDEAS.includes(step) ? PICKS.length : PICKS.length + 1);

const isHeld = (step: StepKey) => step === "skipped" || HELD.includes(step);

/** The one item's usual email: the same template its own send would use (AC-2). */
const standalone = (parts: CombinedPart[]): RenderedEmail => {
  const [p] = parts;
  return (TEMPLATES[p.kind] as (d: unknown, l: unknown) => RenderedEmail)(p.data, p.links);
};

/**
 * Sends a buyer's held round emails (T129). The first job to run claims all of them; later ones
 * find nothing ("busy"). Each item is checked against the round as it is now (the buyer may have
 * picked, said no to the ideas, or the ideas arrived during the wait) and built with today's code.
 * One item gets its usual email, more get layout A. It ignores the switches: held emails always go.
 */
export async function runMorningMessage(message: MorningMessage, deps: MorningJobDeps): Promise<JobResult> {
  const { store, morning } = deps;
  const { userId } = message;
  const batchId = (deps.newId ?? randomUUID)();
  const claimed = await morning.claim(userId, batchId);
  if (claimed.length === 0) return "busy";

  const items: Item[] = [];
  for (const key of claimed) {
    const ids = { round_id: key.roundId, user_id: userId, step: key.step, batch_id: batchId };
    try {
      const reason = await dropReason(key, store);
      if (typeof reason === "string") {
        await morning.finish(batchId, [key]);
        logEvent("morning.item_dropped", { ...ids, reason });
        continue;
      }
      items.push({ key, input: buildEmail(key.step, reason.round, reason.ctx, {}) });
    } catch (err) {
      logEvent("morning.item_failed", { ...ids, ...errorFields(err) });
      // Usually a database blip: give the whole batch back and let the queue run the job again.
      // A skip's round never runs again, so releasing it to the tick would lose it.
      await morning.unclaim(batchId);
      throw err;
    }
  }
  if (items.length === 0) return "advanced";
  items.sort((a, b) => rank(a.key.step) - rank(b.key.step) || Date.parse(a.key.heldAt) - Date.parse(b.key.heldAt));

  const keys = items.map((i) => i.key);
  const steps = keys.map((k) => k.step).join(",");
  const result = await notifyCombined(
    {
      userId,
      items: items.map((i) => i.input),
      render: items.length === 1 ? standalone : (parts) => renderMorning(parts as MorningPart[]),
      idempotencyKey: batchId,
    },
    deps.notify,
  );
  if (result.ok) {
    await morning.finish(batchId, keys);
    logEvent("morning.sent", { user_id: userId, batch_id: batchId, items: items.length, steps });
    return "advanced";
  }
  if (result.outcome === "maybe_sent" && items.length === 1) {
    // One item may have gone: keep its key, as a fallback send that may have gone does.
    await morning.finish(batchId, keys);
    logEvent("morning.send_uncertain", { user_id: userId, batch_id: batchId, items: 1, steps, alert: true });
    return "failed";
  }
  if (result.outcome === "maybe_sent") {
    // A lost email beats a duplicate (T121): they stay claimed until someone looks (operations.md).
    logEvent("morning.send_uncertain", { user_id: userId, batch_id: batchId, items: items.length, steps, alert: true });
    return "failed";
  }
  if (result.outcome === "not_sent") {
    await morning.unclaim(batchId);
    throw new Error(`The morning email wasn't sent: ${result.error}`);
  }
  // Refused: nothing went, so each item goes on its own now; one refused there goes back to the tick.
  if (items.length > 1) logEvent("morning.fallback", { user_id: userId, batch_id: batchId, items: items.length });
  let anyRefused = false;
  for (const item of items) {
    const ids = { round_id: item.key.roundId, user_id: userId, step: item.key.step, batch_id: batchId };
    const one = items.length > 1 ? await notify(item.input, deps.notify) : { ok: false as const, error: result.error };
    if (one.ok) {
      await morning.finish(batchId, [item.key]);
    } else if (one.maybeSent) {
      await morning.finish(batchId, [item.key]);
      logEvent("morning.send_uncertain", { ...ids, alert: true });
    } else if (item.key.step === "skipped") {
      // Its round is finished and never runs again: keep the key and alert, as a refused skip does.
      anyRefused = true;
      await morning.finish(batchId, [item.key]);
      logEvent("round_skip_email_failed", { ...ids, alert: true });
    } else {
      anyRefused = true;
      await morning.release(item.key.roundId, item.key.step, batchId);
      logEvent("morning.item_refused", ids);
    }
  }
  return anyRefused ? "failed" : "advanced";
}

const STILL_WITHOUT_IDEAS: readonly string[] = ["scheduled", "generating"];

/**
 * Why a held item no longer goes, or the round and context to build it from. A pick goes only
 * while its round awaits approval with that exact key; a no-ideas email only while the round still
 * has no ideas (scheduled, where a round that told no ideas waits, or generating again) and the
 * too-late email hasn't been recorded. A renamed key (heads_up@1) isn't a
 * held step, so it's dropped. A plain skip always goes.
 */
async function dropReason(key: HeldSend, store: RoundStore): Promise<string | { round: EmailRound; ctx: RoundContext }> {
  if (!isHeld(key.step)) return "renamed";
  const round = await store.emailRound(key.roundId);
  if (!round) return "gone";
  const sent = await store.sentSteps(key.roundId);
  if (PICKS.includes(key.step) && (round.status !== "awaiting_approval" || !sent.has(key.step))) return "acted";
  if (NO_IDEAS.includes(key.step) && (!STILL_WITHOUT_IDEAS.includes(round.status) || sent.has("no_ideas_late"))) return "ideas_moved_on";
  return { round, ctx: await store.roundContext(key.roundId) };
}
