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

/** Where the brand starts in the words, by the rules of namesBrand. */
function brandAt(w: string[], brand: string[]): number[] {
  const joined = brand.join("");
  const last = brand.length - 1;
  const same = (word: string, want: string) => word === want || word === `${want}s`;
  const at: number[] = [];
  w.forEach((word, i) => {
    if (same(word, joined) || brand.every((b, k) => (k === last ? same(w[i + k] ?? "", b) : w[i + k] === b))) at.push(i);
  });
  return at;
}

/**
 * Whether the text names the brand, as whole words: one word spelling all of it ("LeCreuset" for
 * "Le Creuset"), or its words in a row. The last may end in "s" ("Levis", "Crocs"). Words are never
 * glued together, so "GreenPan" doesn't match "Green Pan", "Apple" doesn't match "Pineapple", and
 * "Oxo" doesn't match "Box Organizer": the brand check is what keeps a look-alike from being bought.
 */
function namesBrand(text: string, brand: string[]): boolean {
  return brandAt(words(text), brand).length > 0;
}

// The word lists below are true constants: they're how store titles are written, not business values.
// Words that sit between an accessory phrase and the brand ("fits most YETI", "for the Apple Watch").
const FILLERS = new Set(["the", "your", "all", "most", "a", "an"]);
// One word before the brand that makes the listing something for it, not by it. Plain "for" is
// weak: a maker's own title can say "Case for iPhone, Made by OtterBox", so it counts only when
// every mention follows it. The rest count at any mention, since accessory titles repeat the brand.
const WEAK_WORD = "for";
const STRONG_WORDS = new Set(["fits", "fit", "compatible"]);
// Two-word phrases before the brand, by their last word: "compatible with", "for use with", "similar to".
// A Map, not an object, so a title word like "constructor" can't find an inherited property.
const STRONG_PAIRS = new Map<string, Set<string>>([
  ["with", new Set(["compatible", "works", "use", "affiliated"])],
  ["to", new Set(["alternative", "similar"])],
  ["by", new Set(["inspired"])],
]);
// A word right after the brand that makes it a knock-off: "LEGO Compatible Bricks", "Stanley Style Tumbler".
const AFTER_WORDS = new Set(["compatible", "style"]);
// Words a maker's own title may start with before its name: "Official Brita …", "2024 Brita …".
const LEAD_WORDS = new Set(["official", "genuine", "original", "authentic", "new", "the"]);

/** The phrase before the brand at word `i`: "strong", "weak" (plain "for") or none. */
function phraseBefore(w: string[], i: number): "strong" | "weak" | null {
  let j = i - 1;
  while (j >= 0 && FILLERS.has(w[j]!)) j--;
  if (j < 0) return null;
  if (STRONG_WORDS.has(w[j]!) || STRONG_PAIRS.get(w[j]!)?.has(w[j - 1] ?? "")) return "strong";
  return w[j] === WEAK_WORD ? "weak" : null;
}

/** Whether the title starts with the brand, after words like "Official" or a year. */
function leadsWith(w: string[], at: number): boolean {
  let j = 0;
  while (j < at && (LEAD_WORDS.has(w[j]!) || /^(19|20)\d\d$/.test(w[j]!))) j++;
  return j === at;
}

/**
 * How a title stands to the brand. "look_alike": it names the brand to sell something else: a
 * mention after "compatible with", "fits", "for use with" and the like, or every mention after
 * "for" ("Replacement Lid for YETI"); the brand followed by "compatible" or "style"; a title that
 * calls itself a dupe; or a replacement part that doesn't start with the brand. The maker's own
 * listings start with their name ("Official Brita Replacement Filters"), so those are kept.
 * With no brand to look for, every title counts as "named".
 */
export function brandOnTitle(title: string, brand: string | null): "named" | "absent" | "look_alike" {
  const want = brand === null ? [] : brandWords(brand);
  if (want.length === 0) return "named";
  const w = words(title);
  const at = brandAt(w, want);
  if (at.length === 0) return "absent";
  if (w.includes("dupe") || w.includes("dupes")) return "look_alike";
  if (!leadsWith(w, at[0]!) && (w.includes("replacement") || w.includes("replacements"))) return "look_alike";
  const before = at.map((i) => phraseBefore(w, i));
  if (before.includes("strong") || before.every((p) => p === "weak")) return "look_alike";
  // The word after a mention: one word spelling the brand, or its words in a row.
  const after = at.map((i) => (w[i] === want.join("") || w[i] === `${want.join("")}s` ? w[i + 1] : w[i + want.length]));
  return after.some((x) => x !== undefined && AFTER_WORDS.has(x)) ? "look_alike" : "named";
}

/** The first hit whose title names the brand and isn't a look-alike (brandOnTitle); with no brand, the first hit. */
export function matchHit(hits: ZincHit[], brand: string | null): ZincHit | null {
  return hits.find((h) => brandOnTitle(h.title, brand) === "named") ?? null;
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
 * parallel; a candidate Amazon misses adds a Walmart search before its offers (T124), so three Zinc
 * calls in a row. The list pass (ALL-29): its start window, plus two Zinc timeouts for the last gift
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
  return 2 * aiTimeoutMs + 3 * zincTimeoutMs + listPassMs + zincTimeoutMs;
}

/** True when another ranking call's worst-case cost still fits under the run's cap. */
export function canAffordRank(spentCents: number, rankWorstCents: number, maxCents: number): boolean {
  return spentCents + rankWorstCents <= maxCents;
}
