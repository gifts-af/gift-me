// Pure rules for choosing and keeping gift ideas (ALL-27). No I/O: the Zinc
// shapes are already translated by the adapter, and every number (budget,
// tax, fee, timeouts, limits) arrives as an argument (T23).

import { classifyTotal, estimatedTotalCents } from "./budget";
import { chargeCents, type FeeInputs } from "./card-fees";
import { compareDates, type CalendarDate } from "./dates";
import { arriveBy, canArriveInTime, orderBy, type ScheduleSettings } from "./schedule";
import { taxCentsAt } from "./tax";

/**
 * Whether a saved idea or quote ordered on `orderDate` still arrives in time, as placing checks it.
 * No delivery range saved: fail closed with the worst case the round schedule plans for
 * (planning_delivery_days, no handling).
 */
export function ideaArrivesInTime(
  p: { occasionDate: CalendarDate; orderDate: CalendarDate; handlingDaysMax: number | null; deliveryDaysMax: number | null },
  s: ScheduleSettings,
): boolean {
  return canArriveInTime(
    {
      occasionDate: p.occasionDate,
      orderDate: p.orderDate,
      handlingDaysMax: p.deliveryDaysMax === null ? 0 : (p.handlingDaysMax ?? 0),
      deliveryDaysMax: p.deliveryDaysMax ?? s.planningDeliveryDays,
    },
    s,
  );
}

/** A search hit. The brand is matched against the title. `imageUrl`: Zinc's photo, https only, when the hit has one. */
export type ZincHit = { productId: string; title: string; priceCents: number | null; imageUrl?: string };

export type ZincOffer = {
  offerId: string | null;
  priceCents: number;
  shippingCents: number;
  available: boolean;
  condition: string;
  buyBox: boolean;
  firstParty: boolean;
  sellerName: string | null;
  handlingDaysMax: number;
  deliveryDaysMin: number;
  deliveryDaysMax: number;
};

export type DropReason =
  | "not_found"
  | "unavailable"
  | "late"
  | "over_limit"
  | "given_or_rejected"
  | "sensitive"
  | "names"
  | "vendor_error"
  | "duplicate";

/**
 * Words compared the way people read a brand: no case, accents, trademark signs or punctuation,
 * "&" read as "and", and a possessive "'s" dropped ("Ben & Jerry's" is ben, and, jerry).
 */
function words(text: string): string[] {
  return text
    .replace(/[™®©℠]/g, " ")
    .normalize("NFKD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/&/g, " and ")
    .replace(/['’‘`]s(?![\p{L}\p{N}])/gu, "")
    .replace(/['’‘`]/g, "")
    .split(/[^\p{L}\p{N}]+/u)
    .filter((w) => w.length > 0);
}

/**
 * Endings that name the company, not the brand: a title says "Yeti", not "Yeti Inc". A true
 * constant, like the words themselves, not a business value.
 */
const COMPANY_SUFFIXES = new Set(["inc", "co", "llc", "ltd", "corp"]);

/**
 * The brand's words, without a company suffix ("Levi Strauss & Co." is levi, strauss). A leading
 * "the" goes only when two words stay, so "The Ordinary" isn't left as one everyday word. Empty
 * when nothing is left to look for.
 */
function brandWords(brand: string): string[] {
  const w = words(brand);
  while (w.length > 1 && COMPANY_SUFFIXES.has(w[w.length - 1]!)) {
    w.pop();
    if (w.length > 1 && w[w.length - 1] === "and") w.pop();
  }
  if (w.length === 1 && COMPANY_SUFFIXES.has(w[0]!)) w.pop();
  if (w.length > 2 && w[0] === "the") w.shift();
  return w;
}

/**
 * Whether the text names the brand, as whole words: one word spelling all of it ("LeCreuset" for
 * "Le Creuset"), or its words in a row. The last may end in "s" ("Levis", "Crocs"). Words are never
 * glued together, so "GreenPan" doesn't match "Green Pan", "Apple" doesn't match "Pineapple", and
 * "Oxo" doesn't match "Box Organizer": the brand check is what keeps a look-alike from being bought.
 */
function namesBrand(text: string, brand: string[]): boolean {
  const w = words(text);
  const joined = brand.join("");
  const last = brand.length - 1;
  const same = (word: string, want: string) => word === want || word === `${want}s`;
  return w.some(
    (word, i) => same(word, joined) || brand.every((b, k) => (k === last ? same(w[i + k] ?? "", b) : w[i + k] === b)),
  );
}

/** The first hit whose title names the brand (namesBrand); with no brand, the first hit. */
export function matchHit(hits: ZincHit[], brand: string | null): ZincHit | null {
  const want = brand === null ? [] : brandWords(brand);
  if (want.length === 0) return hits[0] ?? null;
  return hits.find((h) => namesBrand(h.title, want)) ?? null;
}

/** The search text with the brand in front when it doesn't already name it, so the hits it finds can pass matchHit. */
export function searchWithBrand(search: string, brand: string | null): string {
  if (brand === null) return search;
  const want = brandWords(brand);
  if (want.length === 0 || namesBrand(search, want)) return search;
  return `${brand.replace(/[™®©℠]/g, "").trim()} ${search}`;
}

/** Available, new offers only; buy box first, then first party, then the fastest delivery. */
export function pickOffer(offers: ZincOffer[]): ZincOffer | null {
  const usable = offers.filter((o) => o.available && o.condition.trim().toLowerCase() === "new");
  const days = (o: ZincOffer) => o.handlingDaysMax + o.deliveryDaysMax;
  usable.sort(
    (a, b) => Number(b.buyBox) - Number(a.buyBox) || Number(b.firstParty) - Number(a.firstParty) || days(a) - days(b),
  );
  return usable[0] ?? null;
}

export type JudgeContext = {
  budgetCents: number | null;
  overBudgetPct: number;
  /** The tax rate for the person's address, in basis points (taxRateFor; 800 = 8%). */
  taxRateBps: number;
  occasionDate: CalendarDate | null;
  orderDate: CalendarDate;
  excluded: ReadonlySet<string>;
  /** After a "Too pricey" rejection (ALL-29): a total at or above this drops as over_limit. */
  maxTotalCents: number | null;
  /**
   * The card fees at today's settings. The budget is judged on the whole charge, GiftsAF fee
   * included (planning 66); the total kept is the goods alone.
   */
  cardFees: FeeInputs;
};

export function judgeCandidate(
  c: { productId: string; offer: ZincOffer },
  ctx: JudgeContext,
  s: ScheduleSettings,
): { keep: true; totalCents: number; fit: "within" | "over"; arriveBy: CalendarDate | null } | { keep: false; reason: DropReason } {
  const { offer } = c;
  if (ctx.excluded.has(c.productId)) return { keep: false, reason: "given_or_rejected" };
  if (!offer.available) return { keep: false, reason: "unavailable" };
  if (
    ctx.occasionDate !== null &&
    !canArriveInTime(
      {
        occasionDate: ctx.occasionDate,
        orderDate: ctx.orderDate,
        handlingDaysMax: offer.handlingDaysMax,
        deliveryDaysMax: offer.deliveryDaysMax,
      },
      s,
    )
  ) {
    return { keep: false, reason: "late" };
  }
  const taxCents = taxCentsAt(offer.priceCents, ctx.taxRateBps);
  const totalCents = estimatedTotalCents({ priceCents: offer.priceCents, shippingCents: offer.shippingCents, taxCents, feeCents: 0 });
  if (ctx.maxTotalCents !== null && totalCents >= ctx.maxTotalCents) return { keep: false, reason: "over_limit" };
  const judged = chargeCents(totalCents, ctx.cardFees);
  const fit = classifyTotal(judged, ctx.budgetCents, ctx.overBudgetPct);
  if (fit === "dropped") return { keep: false, reason: "over_limit" };
  return {
    keep: true,
    totalCents,
    fit,
    arriveBy: ctx.occasionDate === null ? null : arriveBy(ctx.orderDate, offer.handlingDaysMax, offer.deliveryDaysMax),
  };
}

/** From a ranked list: up to `keepMax` within budget, plus the first over budget. Order kept. */
export function keepIdeas<T extends { fit: "within" | "over" }>(ranked: T[], keepMax: number): T[] {
  let within = 0;
  let over = false;
  return ranked.filter((r) => {
    if (r.fit === "within") return within++ < keepMax;
    if (over) return false;
    over = true;
    return true;
  });
}

function nameRegex(names: string[]): RegExp | null {
  const usable = names
    .map((n) => n.trim())
    .filter((n) => n.length >= 2)
    .map((n) => n.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
  if (usable.length === 0) return null;
  return new RegExp(`(?<![\\p{L}\\p{N}])(?:${usable.join("|")})(?![\\p{L}\\p{N}])`, "giu");
}

/** Replaces whole-word names (any case) with "them". Names under 2 letters are ignored. */
export function redactNames(text: string, names: string[]): string {
  const re = nameRegex(names);
  return re ? text.replace(re, "them") : text;
}

export function mentionsName(text: string, names: string[]): boolean {
  const re = nameRegex(names);
  return re ? re.test(text) : false;
}

/** The budget an idea run uses: the occasion's own, else the person's base, else the account default (T73). */
export function appliedBudget(own: number | null, base: number | null, byDefault: number | null): number | null {
  return own ?? base ?? byDefault;
}

/** The soonest occasion an order placed today can still reach, else null. */
export function onDemandOccasion(
  occasions: { date: CalendarDate; ownBudgetCents: number | null }[],
  today: CalendarDate,
  s: ScheduleSettings,
): { date: CalendarDate; ownBudgetCents: number | null } | null {
  const reachable = occasions.filter((o) => orderBy(o.date, today, s) !== null);
  reachable.sort((a, b) => compareDates(a.date, b.date));
  return reachable[0] ?? null;
}

/** A true constant: rates are per second. */
const SECOND_MS = 1000;

/**
 * How long after it begins the list pass may still start a gift: its lookups at Zinc's full rate,
 * plus two Zinc timeouts, so the capped pass, which waits for one batch of gifts before the next
 * (T105), still reaches well down a list when Zinc is slow. The full rate, not a run's share of it,
 * so the window doesn't grow with the number of runs; a shared rate can start the last batch's
 * gifts a second or two late, which the tick deadline's slack covers.
 */
export function listPassStartWindowMs(zincTimeoutMs: number, listLookupsMax: number, zincRequestsPerSecond: number): number {
  return Math.ceil((listLookupsMax * SECOND_MS) / zincRequestsPerSecond) + 2 * zincTimeoutMs;
}

/**
 * Longest a run can take. The brainstorm: AI and Zinc each get one retry, and its lookups run in
 * parallel. The list pass (ALL-29): its start window, plus two Zinc timeouts for the last gift
 * started, whose details lookup Zinc may reject before its store check runs. The photo calls run
 * in parallel after that: one more Zinc timeout.
 */
export function ideaRunWorstMs(
  aiTimeoutMs: number,
  zincTimeoutMs: number,
  listLookupsMax: number,
  zincRequestsPerSecond: number,
): number {
  const listPassMs = listPassStartWindowMs(zincTimeoutMs, listLookupsMax, zincRequestsPerSecond) + 2 * zincTimeoutMs;
  return 2 * aiTimeoutMs + 2 * zincTimeoutMs + listPassMs + zincTimeoutMs;
}

/** True when another ranking call's worst-case cost still fits under the run's cap. */
export function canAffordRank(spentCents: number, rankWorstCents: number, maxCents: number): boolean {
  return spentCents + rankWorstCents <= maxCents;
}
