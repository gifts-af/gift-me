// Buying a gift straight from someone's list (T104): which occasions it can be for, and the
// per-gift cap. Pure: settings and today's date come in as arguments (T23).

import { compareDates, maxDate, parseDate, type CalendarDate } from "./dates";
import { nextOccurrence, type OccasionRule } from "./occasions";
import { ideaArrivesInTime } from "./ideas";
import { planRoundStart, roundStartDate, type ScheduleSettings } from "./schedule";

export type ListBuyOccasion = {
  occasionId: string;
  /** The existing round's own date (it keeps it when the occasion moves), else the rule's next date. */
  occasionDate: CalendarDate;
  occasionYear: number;
  /** The round's ship-by: the existing round's, or the one a new round would get. */
  roundShipBy: CalendarDate;
  /**
   * When a new round for it would start (today, if its normal start has passed). Only used when
   * creating a round; an existing round keeps its own schedule.
   */
  startDate: CalendarDate;
};

/** Rounds that can never take another gift; a round that's only busy for now stays offered. */
const FINISHED: ReadonlySet<string> = new Set(["delivered", "complete", "skipped"]);

/**
 * The occasions a list gift can be bought for, nearest first. Each passes both tests the approval
 * makes: ordered today, the gift arrives in time as placing checks it (ideaArrivesInTime), and the
 * round's ship-by is after today. An occasion whose round this year is delivered, complete, skipped
 * or closed is left out. An occasion's next date is always within a year, so this never looks
 * further than 12 months. Two occasions on the same day are ordered by id.
 */
export function listBuyOccasions(p: {
  occasions: (OccasionRule & { id: string })[];
  /** This person's rounds, matched by occasion and year; a round with no year never matches. */
  existing: {
    occasionId: string;
    occasionYear: number | null;
    occasionDate: CalendarDate;
    shipByDeadline: CalendarDate;
    status: string;
    closedAt: string | null;
  }[];
  /** The quote's delivery range; null when it has none. */
  delivery: { handlingDaysMax: number | null; deliveryDaysMax: number | null };
  today: CalendarDate;
  s: ScheduleSettings;
}): ListBuyOccasion[] {
  const offered: ListBuyOccasion[] = [];
  for (const occasion of p.occasions) {
    const next = nextOccurrence(occasion, p.today);
    const occasionYear = parseDate(next).year;
    const round = p.existing.find((r) => r.occasionId === occasion.id && r.occasionYear === occasionYear);
    if (round && (round.closedAt !== null || FINISHED.has(round.status))) continue;
    const occasionDate = round ? round.occasionDate : next;
    if (!ideaArrivesInTime({ occasionDate, orderDate: p.today, ...p.delivery }, p.s)) continue;
    const roundShipBy = round ? round.shipByDeadline : planRoundStart(occasionDate, p.today, p.s)?.deadline;
    if (!roundShipBy || compareDates(roundShipBy, p.today) <= 0) continue;
    offered.push({
      occasionId: occasion.id,
      occasionDate,
      occasionYear,
      roundShipBy,
      startDate: maxDate(p.today, roundStartDate(occasionDate, p.s)),
    });
  }
  return offered.sort(
    (a, b) => compareDates(a.occasionDate, b.occasionDate) || (a.occasionId < b.occasionId ? -1 : a.occasionId > b.occasionId ? 1 : 0),
  );
}

function checkCents(value: number, what: string): void {
  if (!Number.isInteger(value) || value < 0) {
    throw new RangeError(`${what} must be whole cents, 0 or more; got ${value}`);
  }
}

/**
 * A list-bought order's own cap: its estimate plus the price margin, rounded down, less the fee,
 * and never above the cap the buyer was shown. It counts no other order of the round.
 *
 * Units as capsForPayer, and `shownCapCents` is in the same units as `totalCents`. A card order
 * passes its whole charge as `totalCents`, fee 0, and the cap M ("never charge more than") as `shownCapCents`;
 * the result is a cap on the whole charge, which the caller turns into the goods cap with
 * goodsCapCents, so the charge stays within M. A wallet order would pass its estimate, Zinc's fee
 * and M less that fee; that branch exists only to match capsForPayer, since list buying is
 * card-only.
 */
export function listBuyCapCents(p: { totalCents: number; feeCents: number; marginPct: number; shownCapCents: number }): number {
  checkCents(p.totalCents, "Total");
  checkCents(p.feeCents, "Fee");
  checkCents(p.shownCapCents, "Shown cap");
  if (!Number.isFinite(p.marginPct) || p.marginPct < 0) {
    throw new RangeError(`Margin percent must be 0 or more; got ${p.marginPct}`);
  }
  const cap = Math.min(Math.floor((p.totalCents * (100 + p.marginPct)) / 100) - p.feeCents, p.shownCapCents);
  if (cap <= 0) throw new RangeError(`No room for this order (max_price would be ${cap} cents)`);
  return cap;
}

/**
 * The round's other orders an order's cap may count. A list-bought order has its own budget, so it
 * counts none; a round order counts the round's other orders, never a list-bought one, so neither
 * kind can squeeze the other's cap or re-buy.
 */
export function capOrders<T extends { id: string; list_buy: boolean }>(order: T, all: T[]): T[] {
  if (order.list_buy) return [];
  return all.filter((o) => o.id !== order.id && !o.list_buy);
}
