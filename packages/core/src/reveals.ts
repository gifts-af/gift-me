// When a list owner's claimed gifts are revealed (planning decision 73). A reveal
// comes a week after an occasion, but waits for any counting date that falls
// soon after, since gifts for close dates can't be told apart; dates chain.
// A shared holiday never waits for another shared holiday: today Christmas is
// the only shared one in a group, because Valentine's Day never holds anything
// back and gets its own reveal (dueValentineReveal).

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
  birthday: { month: number; day: number } | null;
  /** From friends who have it on and whom the owner linked back. */
  anniversaries: { month: number; day: number }[];
};
/** `first` is the group's first day, for its label's year. */
export type DueReveal = { first: CalendarDate; cutoff: CalendarDate; occasions: RevealOccasion[]; late: boolean };

// A chain never runs longer than a year, so dates can't hold a reveal back forever.
const DAYS_IN_YEAR = 365;
const ORDER: RevealOccasion[] = ["anniversary", "birthday", "christmas", "valentines_day"];

type Dated = { date: CalendarDate; occasions: RevealOccasion[] };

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
    if (facts.birthday) add(occasionDateInYear({ kind: "birthday", ...facts.birthday }, year), "birthday");
    for (const a of facts.anniversaries) add(occasionDateInYear({ kind: "anniversary", ...a }, year), "anniversary");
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
  const occasions = new Set<RevealOccasion>(dates[0].occasions);
  for (const d of dates.slice(1)) {
    if (compareDates(d.date, addDays(last, rules.joinDays)) > 0 || compareDates(d.date, cap) > 0) break;
    last = d.date;
    d.occasions.forEach((o) => occasions.add(o));
  }

  return due(first, last, [...occasions], facts.today, rules);
}

/** The latest Valentine's Day whose reveal day has come, on or after `since`. */
export function dueValentineReveal(today: CalendarDate, since: CalendarDate, rules: RevealRules): DueReveal | null {
  const { year } = parseDate(today);
  for (const y of [year, year - 1]) {
    const v = occasionDateInYear({ kind: "valentines_day" }, y);
    if (compareDates(addDays(v, rules.delayDays), today) <= 0) {
      return compareDates(v, since) >= 0 ? due(v, v, ["valentines_day"], today, rules) : null;
    }
  }
  return null;
}

function due(first: CalendarDate, cutoff: CalendarDate, occasions: RevealOccasion[], today: CalendarDate, rules: RevealRules): DueReveal | null {
  const day = addDays(cutoff, rules.delayDays);
  if (compareDates(day, today) > 0) return null;
  // Occasions come in date order (same-day ones in ORDER), which is the order the words read.
  return { first, cutoff, occasions, late: compareDates(today, addDays(day, rules.catchUpDays)) > 0 };
}

const WORDS: Record<RevealOccasion, { owner: string; neutral: string }> = {
  birthday: { owner: "your birthday", neutral: "birthday" },
  christmas: { owner: "Christmas", neutral: "Christmas" },
  anniversary: { owner: "your anniversary", neutral: "anniversary" },
  valentines_day: { owner: "Valentine's Day", neutral: "Valentine's Day" },
};

/** "your birthday and Christmas", or "birthday and Christmas" for friends and visitors. */
export function occasionWords(occasions: RevealOccasion[], voice: "owner" | "neutral"): string {
  const words = occasions.map((o) => WORDS[o][voice]);
  return words.length <= 1 ? (words[0] ?? "") : `${words.slice(0, -1).join(", ")} and ${words[words.length - 1]}`;
}
