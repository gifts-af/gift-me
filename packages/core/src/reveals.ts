// When a list owner's claimed gifts are revealed (planning decision 73). A reveal
// comes a week after an occasion, but waits for any counting date that falls
// soon after, since gifts for close dates can't be told apart; dates chain.
// A shared holiday never waits for another shared holiday. Valentine's Day never
// holds anything back and usually gets its own reveal (dueValentineReveal), but
// like Christmas it waits for a personal date soon after, and then joins that
// group's reveal.

import { addDays, compareDates, parseDate, type CalendarDate } from "./dates";
import { occasionDateInYear } from "./occasions";

export type RevealOccasion = "birthday" | "christmas" | "anniversary" | "valentines_day";
export type RevealRules = { delayDays: number; joinDays: number; catchUpDays: number };
export type RevealFacts = {
  today: CalendarDate;
  /** The last day already revealed; null before the first reveal. */
  lastCutoff: CalendarDate | null;
  /** Where a list with no reveal yet starts looking (list_reveal_since). */
  since: CalendarDate;
  /** `savedOn`: the day it was last saved. A birthday saved after its date doesn't count that year. */
  birthday: { month: number; day: number; savedOn?: CalendarDate } | null;
  /** From friends who have it on and whom the owner linked back. */
  anniversaries: { month: number; day: number }[];
  /** Whether a friend the owner linked back has Valentine's Day on. */
  valentines?: boolean;
  /** The days (Hawaii) those friends made the claims still on the list. */
  valentineClaims?: CalendarDate[];
};
/**
 * `first` is the group's first day, for its label's year. `holdValentineClaimsFrom`: in a group
 * that ends shortly before a Valentine's Day, the Valentine's friends' claims from this day on
 * wait for that Valentine's reveal (planning decision 73); null when nothing is held.
 */
export type DueReveal = {
  first: CalendarDate;
  cutoff: CalendarDate;
  occasions: RevealOccasion[];
  late: boolean;
  holdValentineClaimsFrom: CalendarDate | null;
};

// A chain never runs longer than a year, so dates can't hold a reveal back forever.
const DAYS_IN_YEAR = 365;
const ORDER: RevealOccasion[] = ["anniversary", "birthday", "christmas", "valentines_day"];

type Dated = { date: CalendarDate; occasions: RevealOccasion[] };

/** The owner's own dates in a year: the birthday (if saved by then) and anniversaries. */
function personalDates(facts: RevealFacts, year: number): { date: CalendarDate; occasion: RevealOccasion }[] {
  const out: { date: CalendarDate; occasion: RevealOccasion }[] = [];
  const b = facts.birthday;
  if (b) {
    const date = occasionDateInYear({ kind: "birthday", month: b.month, day: b.day }, year);
    // An edit after the day would otherwise reveal claims early (planning decision 73).
    if (!b.savedOn || compareDates(b.savedOn, date) <= 0) out.push({ date, occasion: "birthday" });
  }
  for (const a of facts.anniversaries) out.push({ date: occasionDateInYear({ kind: "anniversary", ...a }, year), occasion: "anniversary" });
  return out;
}

/** Whether this Valentine's Day waits for a personal date within joinDays after it. */
function valentineWaits(facts: RevealFacts, v: CalendarDate, rules: RevealRules): boolean {
  const until = addDays(v, rules.joinDays);
  // A date on Feb 14 itself counts too: one reveal, named for both.
  return personalDates(facts, parseDate(v).year).some((p) => compareDates(p.date, v) >= 0 && compareDates(p.date, until) <= 0);
}

/** Whether a Valentine's friend claimed after that Christmas and by this Valentine's Day, so it counts. */
function partnerClaimed(facts: RevealFacts, v: CalendarDate): boolean {
  const from = addDays(occasionDateInYear({ kind: "christmas" }, parseDate(v).year - 1), 1);
  return (facts.valentineClaims ?? []).some((d) => compareDates(d, from) >= 0 && compareDates(d, v) <= 0);
}

function datesFrom(facts: RevealFacts, start: CalendarDate): Dated[] {
  const byDay = new Map<CalendarDate, Set<RevealOccasion>>();
  const add = (date: CalendarDate, occasion: RevealOccasion) => {
    if (compareDates(date, start) < 0) return;
    if (!byDay.has(date)) byDay.set(date, new Set());
    byDay.get(date)!.add(occasion);
  };
  // One year past today is enough for a group that's due by today to have closed.
  const lastYear = parseDate(facts.today).year + 1;
  for (let year = parseDate(start).year; year <= lastYear; year++) {
    add(occasionDateInYear({ kind: "christmas" }, year), "christmas");
    for (const p of personalDates(facts, year)) add(p.date, p.occasion);
  }
  return [...byDay.entries()]
    .sort(([a], [b]) => compareDates(a, b))
    .map(([date, set]) => ({ date, occasions: ORDER.filter((o) => set.has(o)) }));
}

export function dueGroupReveal(facts: RevealFacts, rules: RevealRules): DueReveal | null {
  const start = facts.lastCutoff ? addDays(facts.lastCutoff, 1) : facts.since;
  const dates = datesFrom(facts, start);
  if (dates.length === 0) return null;

  const first = dates[0].date;
  const cap = addDays(first, DAYS_IN_YEAR);
  let last = first;
  const joined: Dated[] = [dates[0]];
  for (const d of dates.slice(1)) {
    if (compareDates(d.date, addDays(last, rules.joinDays)) > 0 || compareDates(d.date, cap) > 0) break;
    last = d.date;
    joined.push(d);
  }
  // A Valentine's Day inside this group that waited for one of its dates joins it.
  if (facts.valentines) {
    for (let year = parseDate(start).year; year <= parseDate(last).year; year++) {
      const v = occasionDateInYear({ kind: "valentines_day" }, year);
      if (compareDates(v, start) >= 0 && compareDates(v, last) <= 0 && valentineWaits(facts, v, rules) && partnerClaimed(facts, v)) {
        joined.push({ date: v, occasions: ["valentines_day"] });
      }
    }
    joined.sort((a, b) => compareDates(a.date, b.date));
  }
  // Occasions read in date order (same-day ones in ORDER).
  const occasions = [...new Set(joined.flatMap((d) => d.occasions))];
  const reveal = due(joined[0].date, last, occasions, facts.today, rules);
  return reveal && { ...reveal, holdValentineClaimsFrom: valentineHold(facts, last, rules) };
}

/**
 * When a group ends after Christmas and within joinDays before a Valentine's Day, the partner's
 * claims since Christmas may be Valentine's gifts, so they wait for it: the day after that Christmas.
 */
function valentineHold(facts: RevealFacts, cutoff: CalendarDate, rules: RevealRules): CalendarDate | null {
  if (!facts.valentines) return null;
  const { year } = parseDate(cutoff);
  const v = [year, year + 1].map((y) => occasionDateInYear({ kind: "valentines_day" }, y)).find((d) => compareDates(d, cutoff) > 0)!;
  const from = addDays(occasionDateInYear({ kind: "christmas" }, parseDate(v).year - 1), 1);
  if (compareDates(cutoff, from) < 0 || compareDates(v, addDays(cutoff, rules.joinDays)) > 0 || compareDates(v, facts.since) < 0) return null;
  return from;
}

/**
 * The latest Valentine's Day whose reveal day has come, on or after `since`, unless it waits
 * for a personal date soon after (then the group reveal takes it).
 */
export function dueValentineReveal(facts: RevealFacts, rules: RevealRules): DueReveal | null {
  const { today, since } = facts;
  const { year } = parseDate(today);
  for (const y of [year, year - 1]) {
    const v = occasionDateInYear({ kind: "valentines_day" }, y);
    if (compareDates(addDays(v, rules.delayDays), today) <= 0) {
      if (compareDates(v, since) < 0 || valentineWaits(facts, v, rules)) return null;
      return due(v, v, ["valentines_day"], today, rules);
    }
  }
  return null;
}

function due(first: CalendarDate, cutoff: CalendarDate, occasions: RevealOccasion[], today: CalendarDate, rules: RevealRules): DueReveal | null {
  const day = addDays(cutoff, rules.delayDays);
  if (compareDates(day, today) > 0) return null;
  return { first, cutoff, occasions, late: compareDates(today, addDays(day, rules.catchUpDays)) > 0, holdValentineClaimsFrom: null };
}

const WORDS: Record<RevealOccasion, string> = {
  birthday: "birthday",
  christmas: "Christmas",
  anniversary: "anniversary",
  valentines_day: "Valentine's Day",
};

/**
 * "birthday and Christmas": reads after "Hope you had a great" for the owner, and as a label
 * for anyone, so it never says "your".
 */
export function occasionWords(occasions: RevealOccasion[]): string {
  const words = occasions.map((o) => WORDS[o]);
  return words.length <= 1 ? (words[0] ?? "") : `${words.slice(0, -1).join(", ")} and ${words[words.length - 1]}`;
}
