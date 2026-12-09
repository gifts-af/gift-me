import { type AttentionReason, type OccasionKind, type RenamedStepKey, type StepKey } from "@gifts-af/core";
import { chooseBy, OCCASION_NAMES, shortDate } from "@/lib/occasion-format";
import { storeLabel } from "@/lib/store-label";
import { notify, type NotifyDeps, type NotifyInput, type NotifyResult } from "../notify/notify";
import type { NotificationKind } from "../notify/templates";
import type { EmailRound, RoundContext, RoundOrder } from "./store";
import type { Extra } from "./steps";

// The round engine's emails: turns a step and the round's context into a notify() call.

// Pages of the round screen (ALL-29); the emails link to them with plain links, no token.
export const roundPath = (roundId: string) => `/rounds/${roundId}`;
const buyPath = (roundId: string, ideaId: string) => `${roundPath(roundId)}/buy?ideas=${ideaId}`;
export const fixPath = (roundId: string, orderId: string) => `${roundPath(roundId)}/fix/${orderId}`;


/** "$42" or "$38.50". */
export function money(cents: number): string {
  const whole = Math.floor(cents / 100);
  const rest = cents % 100;
  return rest === 0 ? `$${whole}` : `$${whole}.${String(rest).padStart(2, "0")}`;
}

/** "birthday", "Mother's Day": a holiday keeps its capitals in a sentence. */
export function occasionWord(kind: OccasionKind): string {
  return kind === "birthday" || kind === "anniversary" ? OCCASION_NAMES[kind].toLowerCase() : OCCASION_NAMES[kind];
}

// A renamed key (heads_up@1) is only read, never sent. So are the address request and its
// reminders: ideas no longer wait for an address (T115), and only old rounds' records have them.
type TrackingStep = "delivered" | `${"late" | "ontime" | "cancel_late" | "shipped"}:${string}`;
type OldAddressStep = "address_request" | "address_reminder_1" | "address_reminder_2" | "address_final_notice";
type PlainStep = Exclude<
  StepKey,
  | `hold:${string}`
  | `fail:${string}`
  | `ordered:${string}`
  | `late_fail:${string}`
  | "shared_address"
  | RenamedStepKey
  | TrackingStep
  | "reaction_prompt"
  | OldAddressStep
>;
/** Which email a step key sends; the numbered keys group by kind. Failures are told by tellFailures. */
type EmailStep = PlainStep | "hold" | "hold_short" | "hold_deadline" | "fail" | "ordered" | "tracking" | "reaction";

function emailStep(step: StepKey): EmailStep {
  if (step.startsWith("hold:")) {
    if (step.includes(":short:")) return "hold_short";
    return step.endsWith(":deadline") ? "hold_deadline" : "hold";
  }
  if (step.startsWith("fail:")) return "fail";
  if (step.startsWith("ordered:") || step.startsWith("late_fail:")) return "ordered";
  if (step === "delivered" || /^(late|ontime|cancel_late|shipped):/.test(step)) return "tracking";
  if (step === "reaction_prompt") return "reaction";
  return step as PlainStep;
}

export const LIVE_HELD = (o: RoundOrder) => o.status === "held";

export type { EmailRound };

/** Each kind's input is checked on its own, then widened for the caller. */
const input = <K extends NotificationKind>(i: NotifyInput<K>) => i as unknown as NotifyInput<NotificationKind>;

/** Sends a round step's email: buildEmail, then notify. */
export async function sendEmail(step: StepKey, round: EmailRound, ctx: RoundContext, deps: { notify: NotifyDeps }, extra: Extra): Promise<NotifyResult> {
  return notify(buildEmail(step, round, ctx, extra), deps.notify);
}

/**
 * The notify() input for a round step's email, built from the round's current data. Throws for a
 * step no round step sends (failures, ordered, tracking, reactions), as sending one would.
 */
export function buildEmail(step: StepKey, round: EmailRound, ctx: RoundContext, extra: Extra): NotifyInput<NotificationKind> {
  const base = { userId: round.userId, roundId: round.id };
  const occasion = {
    personName: ctx.personName,
    occasion: occasionWord(ctx.occasionKind),
    dateText: shortDate(ctx.occasionDate),
  };
  const ideas = ctx.ideas.map((i) => ({
    title: i.title,
    price: money(i.totalCents),
    ...(i.overBudget ? { overBudget: true } : {}),
    ...(i.arriveBy ? { arriveBy: shortDate(i.arriveBy) } : {}),
    ...(i.store ? { store: storeLabel(i.store)! } : {}),
    ...(i.reason ? { reason: i.reason } : {}),
  }));
  // The approval emails link each idea's "Buy this" and the one button to the round screen with
  // plain links, as the skipped email's button does when another gift is coming. The other emails
  // open the person's page with one-time links that last until the end of the deadline day.
  const approval = {
    choose: { path: roundPath(round.id) },
    ...Object.fromEntries(ctx.ideas.map((i, n) => [`buy${n}`, { path: buyPath(round.id, i.id) }])),
  };
  const link = { action: "open_person" as const, expiresAt: new Date(`${round.shipByDeadline}T23:59:00Z`) };
  // The address hold's emails open the person's address form instead (ALL-81).
  const addressLink = { ...link, action: "add_address" as const };
  // Open guided questions, when there are any (ALL-26, design §6.7).
  const asks = ctx.openQuestions > 0 ? { questions: ctx.openQuestions } : {};
  const questionsLink = ctx.openQuestions > 0 ? { questions: { ...link, action: "answer_questions" as const } } : {};
  // The hold emails (ALL-32): the gifts waiting, and a plain "Cancel this gift" link.
  const cancelLink = { ...link, action: "cancel_held_gift" as const };
  const held = ctx.orders.filter(LIVE_HELD);
  const gifts = { ...occasion, giftTitles: held.map((o) => o.title) };
  const reason: AttentionReason | null = round.attentionReason;

  const kind = emailStep(step);
  switch (kind) {
    case "heads_up":
      return input({
        ...base,
        kind: "heads_up",
        // With no address yet, the heads-up says it's asked for at the pick (T115).
        data: { ...occasion, ...asks, mode: "reminder", ideas, allFromList: ctx.ideas.every((i) => i.fromList), late: round.late, ...(ctx.restored ? { restored: ctx.restored } : {}), ...(ctx.askAddress ? { askAddress: true } : {}) },
        links: { ...approval, ...questionsLink },
      });
    case "reminder_1":
    case "reminder_2":
      return input({ ...base, kind: "reminder", data: { ...occasion, ...asks, ideas }, links: { ...approval, ...questionsLink } });
    case "final_notice":
      return input({
        ...base,
        kind: "final_notice",
        // The day before ship-by: that day's tick closes the round (ALL-116 plan review).
        data: { ...occasion, ideas, orderByText: chooseBy(round.shipByDeadline) },
        links: approval,
      });
    case "held_cancelled":
    case "skipped":
      // A money-path round at its deadline: the buyer had chosen a gift (ALL-32).
      return input({
        ...base,
        kind: "skipped",
        data: {
          ...occasion,
          ...(round.status === "needs_attention" ? { held: true } : {}),
          ...(extra.partial ? { partial: extra.partial } : {}),
        },
        // With another gift coming the round's page has it; with none it only repeats the email.
        links: { open: extra.partial?.coming ? { path: roundPath(round.id) } : link },
      });
    case "missed_on_us":
      return input({ ...base, kind: "missed_on_us", data: gifts, links: { open: link } });
    case "no_ideas":
    case "no_ideas_again":
      return input({
        ...base,
        kind: "no_ideas",
        data: { personName: ctx.personName, again: kind === "no_ideas_again", ...(ctx.ideaRunsSpent ? { spent: true } : {}) },
        links: { questions: { ...link, action: "answer_questions" } },
      });
    case "no_ideas_late":
      // Nothing they tell us now can help, so nothing is asked.
      return input({ ...base, kind: "no_ideas", data: { personName: ctx.personName, again: false, tooLate: true }, links: {} });
    case "hold_trouble":
      return input({ ...base, kind: "hold_trouble", data: gifts, links: { open: link, cancel: cancelLink } });
    case "hold_deadline":
      return input({ ...base, kind: "hold_unconfirmed", data: { ...gifts, giftTitles: unconfirmedTitles(ctx) }, links: { open: link } });
    case "hold":
    case "hold_short":
      return sendHold(reason);
    case "fail":
      // Told by tellFailures and tellClosing, which claim each failure's key first; never a round step.
      throw new Error("Failures are told by tellFailures");
    case "ordered":
      // Sent by tellOrdered, which knows the order (ordered and late_fail); never a round step.
      throw new Error("The ordered and late failure emails are sent by tellOrdered");
    case "tracking":
      // A bought gift's news (shipped, late, on time, store cancelled, delivered) claims its own key; never a round step.
      throw new Error("Tracking news is sent by its own step");
    case "reaction":
      // Sent by runReactions, which claims its key; never a round step.
      throw new Error("The reaction email is sent by runReactions");
    default: {
      const unknown: never = kind;
      throw new Error(`No email for step ${String(unknown)}`);
    }
  }

  function sendHold(r: AttentionReason | null): NotifyInput<NotificationKind> {
    switch (r) {
      case "setup":
        return input({
          ...base,
          kind: "hold_setup",
          data: gifts,
          links: { setup: { ...link, action: "open_settings" }, cancel: cancelLink },
        });
      case "address":
        return input({
          ...base,
          kind: "hold_address",
          data: gifts,
          links: { addAddress: addressLink, cancel: cancelLink },
        });
      case "unconfirmed":
        return input({ ...base, kind: "hold_unconfirmed", data: { ...gifts, giftTitles: unconfirmedTitles(ctx) }, links: { open: link } });
      default:
        throw new Error(`No hold email for reason ${r}`);
    }
  }

}

function unconfirmedTitles(ctx: RoundContext): string[] {
  return ctx.orders.filter((o) => o.status === "unconfirmed").map((o) => o.title);
}
