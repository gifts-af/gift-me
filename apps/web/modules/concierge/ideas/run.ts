import { createHash } from "node:crypto";
import {
  appliedBudget,
  ideaRunWorstMs,
  brandOnTitle,
  canAffordRank,
  judgeCandidate,
  keepIdeas,
  listPassStartWindowMs,
  matchHit,
  mentionsName,
  nextOccurrence,
  onDemandOccasion,
  pickOffer,
  redactNames,
  stripContactDetails,
  relationshipLabel,
  type CalendarDate,
  type DropReason,
  taxCentsAt,
  type JudgeContext,
  type ScheduleSettings,
  type TaxSource,
  type ZincHit,
  type ZincOffer,
} from "@gifts-af/core";
import { brainstorm, rank, rankInputTokensMax, rankWorstCents, type IdeaCandidate } from "@/lib/ai/ideas";
import { AiError, gatewayPrices, type GatewayHttp } from "@/lib/ai/messages";
import { AI_MODELS } from "@/lib/ai/models";
import { isSensitive } from "@/lib/ai/sensitive";
import { errorFields, logEvent } from "@/lib/log";
import { storeName } from "@gifts-af/core/store-page/link";
import type { Cost, RecordCost } from "../costs/record";
import { ZincError, type ZincErrorKind, type ZincHttp } from "../zinc/client";
import {
  listGiftQuote,
  listGiftRoute,
  productKey,
  productDetails,
  productOffers,
  searchProducts,
  type ListGiftQuote,
  type SearchRetailer,
  type ListGiftRoute,
  type ZincRetailer,
  type ZincStep,
} from "../zinc/products";
import type { CachedListQuote, IdeaInputs, IdeaRefusal, IdeaSettings, IdeaStore, ListGift, RunEnd, SavedIdea } from "./store";

// One idea run (ALL-27): the person's own list gifts first (ALL-29), up to the list cap (T105),
// then, with too few of them or room the cap leaves, brainstorm, look each candidate up on Zinc, judge it, rank, and save, each with a
// photo (free sources before Zinc's, T125). Every number is a setting and every client arrives in
// `deps` (E3, T23). Money is capped as it goes (AC-29): the AI's cost from the
// Gateway's figures, and each Zinc call at zinc_lookup_cents. Events carry ids,
// counts, cents and stage names only (E6, T42).

export type IdeaRequest = { userId: string; personId: string; roundId: string | null; signal: AbortSignal };

export type IdeaOutcome =
  | { status: "saved"; count: number }
  | { status: "none" }
  | { status: "no_facts" }
  | { status: "off" }
  | { status: "refused"; reason: IdeaRefusal }
  | { status: "failed" }
  | { status: "cost_cap" }
  | { status: "deadline" }
  | { status: "no_credit" };

export type IdeaDeps = {
  store: IdeaStore;
  gateway: GatewayHttp;
  zinc: { http: ZincHttp; key: string };
  today: CalendarDate;
  /** Milliseconds; Date.now in production. */
  clock: () => number;
  /** Waits for the Zinc rate limit; a timer in production. */
  sleep: (ms: number) => Promise<void>;
  /** How many runs share Zinc's request rate at once (ALL-125); this run gets 1/share of it. Default 1. */
  zincShare?: number;
  /** Records what the run cost, once per part, when it ends. Never throws. */
  recordCost: RecordCost;
  /**
   * A free read of a product's store page for its photo (the lists product's storePagePhoto, T125):
   * an https photo from a product page still on the store, or why not (a fixed token).
   */
  pagePhoto: (url: string, limits: { timeoutMs: number; maxBytes: number }) => Promise<{ ok: true; imageUrl: string } | { ok: false; reason: string }>;
  /**
   * Called once the run's idea_runs row exists, before anything is spent: the Gift ideas screen
   * returns to the buyer here and lets the run go on in the background. Never called for a run
   * that was refused or never started.
   */
  started?: (runId: string) => void;
};

/** A true constant: the rate limit is per second. */
const SECOND_MS = 1000;
/** A true constant. */
const HOUR_MS = 3_600_000;
/** Where an AI idea's link points, by store: the id is the ASIN, or Walmart's item id (T124). */
const IDEA_URL: Record<SearchRetailer, (productId: string) => string> = {
  amazon: (id) => `https://www.amazon.com/dp/${id}`,
  walmart: (id) => `https://www.walmart.com/ip/${id}`,
};

/** What the closing `ideas.run` event reports. */
type Tally = {
  runId: string | null;
  stage: "checks" | "started" | "brainstormed" | "resolved" | "ranked";
  /** Cents so far: `ai` + `lookups`. The cap and idea_runs.cost_cents work from this. */
  spent: number;
  ai: number;
  lookups: number;
  /** List gifts that qualified (ALL-29). */
  listKept: number;
  /** How many candidates the brainstorms asked for (T112), top-ups included. */
  asked: number;
  /** How many the AI's replies held, before the cut to the ask. */
  returned: number;
  /** Extra brainstorms made because the run was short (T119). */
  topUps: number;
  /** Why a short run made no (further) top-up: too little time or room under the cap left. */
  topUpSkipped: "time" | "cost" | null;
  /** Lookups Zinc refused with 429 that were tried again (T119). */
  retries429: number;
  /** Candidates searched at Walmart because Amazon had no hit naming the brand (T124). */
  walmartSearches: number;
  /** Of those, how many Walmart priced and the judge kept, before duplicates and the rank. */
  walmartFinds: number;
  /** Saved ideas whose photo came free from the store's page, and those Zinc's details were paid for (T125). */
  photosFromPage: number;
  photosFromZinc: number;
  /** A top-up left no room for the rank, so the finds were kept in the order found (T119). */
  unranked: boolean;
  candidates: number;
  resolved: number;
  kept: number;
  keepMin: number | null;
  refusal: IdeaRefusal | null;
  error: { name: string; kind: string | null; status: number | null } | null;
  /** The first candidate or list gift lookup a vendor error ended, if any. */
  vendorError: ZincError | null;
  /** Zinc refused the app's own key on some lookup. */
  unauthorized: boolean;
  /** An AI call was cut off, dropped or its reply couldn't be priced, so what it used was never reported. */
  costUnknown: boolean;
  /** An AI reply's cost was added: a later out-of-credit error ends the run as a counted failure. */
  aiPaid: boolean;
  /** Where the tax rate came from, once the person is read; never the address itself (E6). */
  taxSource: TaxSource | null;
};

type Found = {
  c: IdeaCandidate;
  retailer: SearchRetailer;
  hit: ZincHit;
  offer: ZincOffer;
  totalCents: number;
  fit: "within" | "over";
  arriveBy: CalendarDate | null;
};
/**
 * For not_found: how many hits Amazon gave, whether it gave some but none was kept for the brand, and how
 * many of those named the brand only as an accessory or dupe (brandOnTitle); with the Walmart fallback
 * (T124), how many hits Walmart gave. Counts only (E6).
 */
type NotFound = { hits: number; brand_mismatch: boolean; look_alikes: number; walmart_hits?: number };
type Drop = { drop: DropReason; error?: ZincError; notFound?: NotFound };
type Resolved = { found: Found } | Drop | { stopped: true };

/** A true constant: HTTP's "too many requests". */
const TOO_MANY_REQUESTS = 429;

/** Whole cents, rounded up, after dropping float noise below a thousandth of a cent. */
const cents = (x: number) => Math.ceil(Math.round(x * 1000) / 1000);

export async function runIdeas(req: IdeaRequest, deps: IdeaDeps): Promise<IdeaOutcome> {
  const startedMs = deps.clock();
  const t: Tally = {
    runId: null,
    stage: "checks",
    spent: 0,
    ai: 0,
    lookups: 0,
    listKept: 0,
    asked: 0,
    returned: 0,
    topUps: 0,
    topUpSkipped: null,
    retries429: 0,
    walmartSearches: 0,
    walmartFinds: 0,
    photosFromPage: 0,
    photosFromZinc: 0,
    unranked: false,
    candidates: 0,
    resolved: 0,
    kept: 0,
    keepMin: null,
    refusal: null,
    error: null,
    vendorError: null,
    unauthorized: false,
    costUnknown: false,
    aiPaid: false,
    taxSource: null,
  };
  let outcome: IdeaOutcome = { status: "failed" };
  try {
    outcome = await attempt(req, deps, t, startedMs);
  } catch (e) {
    // An AI reply we paid for but couldn't read still counts toward the cap.
    if (e instanceof AiError && e.costCents) paidAi(t, e.costCents);
    t.error = errorNote(e);
    // Out of credit before any AI reply was paid for: no AI was bought, so the run doesn't count (T68).
    // It may still have spent Zinc lookup cents in the list pass; idea_round_runs_per_day counts it, which bounds that.
    const noCredit = e instanceof AiError && e.kind === "no_credit" && !t.aiPaid;
    outcome = { status: req.signal.aborted ? "deadline" : noCredit ? "no_credit" : "failed" };
    if (t.runId !== null) await deps.store.finish(t.runId, outcome.status as RunEnd, cents(t.spent));
  } finally {
    logEvent("ideas.run", {
      ...ids(req, t.runId),
      list_kept: t.listKept,
      candidates_asked: t.asked,
      candidates_returned: t.returned,
      candidates: t.candidates,
      resolved: t.resolved,
      kept: t.kept,
      short: t.keepMin !== null && t.kept < t.keepMin,
      top_ups: t.topUps,
      top_up_skipped: t.topUpSkipped,
      zinc_429_retries: t.retries429,
      walmart_searches: t.walmartSearches,
      walmart_finds: t.walmartFinds,
      photos_from_page: t.photosFromPage,
      photos_from_zinc: t.photosFromZinc,
      ...(t.unranked ? { unranked: true } : {}),
      stage: t.stage,
      outcome: outcome.status,
      refusal: t.refusal,
      cost_cents: cents(t.spent),
      tax_source: t.taxSource,
      ms: deps.clock() - startedMs,
      ...(t.error ? { error: t.error.name, error_kind: t.error.kind, error_status: t.error.status } : {}),
      ...(t.costUnknown ? { costUnknown: true } : {}),
    });
    if (t.unauthorized) logEvent("ideas.zinc_unauthorized", { ...ids(req, t.runId), alert: true });
    await recordRun(req, deps.recordCost, t);
  }
  return outcome;
}

/** What ideas.run says about a failure: fixed tokens and the vendor's HTTP status, never text (E6). */
function errorNote(e: unknown): NonNullable<Tally["error"]> {
  const f = errorFields(e);
  return {
    name: String(f.name),
    kind: typeof f.kind === "string" ? f.kind : null,
    status: typeof f.status === "number" ? f.status : null,
  };
}

/**
 * The run's AI and lookup costs, each recorded on its own, in unrounded cents. A run that never
 * started spent nothing. A recorder that throws can't change how the run ends.
 */
async function recordRun(req: IdeaRequest, recordCost: RecordCost, t: Tally): Promise<void> {
  if (t.runId === null) return;
  const base = { userId: req.userId, ideaRunId: t.runId };
  const parts: Cost[] = [];
  // A call whose cost is unknown is recorded even at 0, so the average shows it's an estimate.
  if (t.ai > 0 || t.costUnknown) parts.push({ ...base, kind: "ai_ideas", cents: t.ai, estimated: t.costUnknown });
  // Zinc reports no price per lookup, so the setting's price is always an estimate.
  if (t.lookups > 0) parts.push({ ...base, kind: "lookup_ideas", cents: t.lookups, estimated: true });
  await Promise.allSettled(parts.map(async (part) => recordCost(part)));
}

/** Adds an AI reply's cost to the run. */
function paidAi(t: Tally, costCents: number) {
  t.spent += costCents;
  t.ai += costCents;
  t.aiPaid = true;
}

function ids(req: IdeaRequest, runId: string | null) {
  return { run_id: runId, user_id: req.userId, person_id: req.personId, round_id: req.roundId };
}

async function attempt(req: IdeaRequest, deps: IdeaDeps, t: Tally, startedMs: number): Promise<IdeaOutcome> {
  const { store } = deps;
  const refuse = (reason: IdeaRefusal): IdeaOutcome => {
    t.refusal = reason;
    return { status: "refused", reason };
  };

  // Nothing above `start` spends money or counts a run (AC-13, AC-15, AC-17).
  const s = await store.settings();
  if (!s.enabled) return { status: "off" };
  if (!(await store.hasPaidFeatures(req.userId))) return refuse("not_paid");
  const inputs = await store.inputs({ userId: req.userId, personId: req.personId, roundId: req.roundId, today: deps.today });
  if (inputs === null) return refuse("not_found");
  t.taxSource = inputs.taxRate.source;
  // A person with no facts can still have gifts on their own list (AC-28).
  if (inputs.facts.length === 0 && inputs.listGifts.length === 0) return { status: "no_facts" };
  const plan = occasionPlan(inputs, deps.today, s.schedule);

  const started = await store.start(req, new Date(deps.clock()));
  if ("refused" in started) {
    // Everyone's cap reached means nobody can suggest ideas today: the owner is alerted (runbook:
    // operations.md > Daily spend limits).
    if (started.refused === "ondemand_limit" || started.refused === "ondemand_total_limit") {
      const total = started.refused === "ondemand_total_limit";
      logEvent("ideas.ondemand_limit_reached", { ...ids(req, null), limit: total ? "total" : "user", ...(total ? { alert: true } : {}) });
    }
    return refuse(started.refused);
  }
  const runId = started.runId;
  t.runId = runId;
  t.stage = "started";
  deps.started?.(runId);
  t.keepMin = s.keepMin;
  logEvent("ideas.run_started", ids(req, runId));

  const end = async (ended: RunEnd): Promise<IdeaOutcome> => {
    // "none" says we looked and found nothing. With a lookup lost to a vendor error we can't say
    // that, and a failed run may try again (T68).
    const outcome = ended === "none" && t.vendorError !== null ? "failed" : ended;
    if (outcome !== ended) t.error = errorNote(t.vendorError);
    await store.finish(runId, outcome, cents(t.spent));
    return { status: outcome } as IdeaOutcome;
  };
  const dropped = (reason: DropReason, kind?: ZincErrorKind, notFound?: NotFound) =>
    logEvent("ideas.candidate_dropped", { run_id: runId, reason, ...(kind ? { kind } : {}), ...notFound });

  // ─── every Zinc call, capped by cost and rate ──
  const limit = limiter(s.zincRequestsPerSecond / (deps.zincShare ?? 1), deps.clock, deps.sleep);
  let capped = false;
  // Set when a lookup fails with an error that ends the run: no new paid call starts after it.
  let stopping = false;
  /**
   * `still`: checked again after the rate limit's wait, so a call that's no longer needed isn't paid for.
   * A 429 (Zinc's "too many requests") is tried again after idea_zinc_429_wait_ms, doubling, up to
   * idea_zinc_429_retries times (T119); each retry waits its turn and is charged like any call.
   * Every other error is thrown at once, as before. `alerts` false: a 401 or 403 here doesn't
   * raise ideas.zinc_unauthorized (the Walmart fallback's calls, T125; Amazon's answer is the key's test).
   */
  const lookup = async <T>(call: () => Promise<T>, still: () => boolean = () => true, alerts = true): Promise<T | "stop"> => {
    for (let retry = 0; ; retry++) {
      if (capped || stopping || req.signal.aborted) return "stop";
      await limit();
      if (stopping || req.signal.aborted || !still()) return "stop";
      if (t.spent + s.zincLookupCents > s.runMaxCents) {
        capped = true;
        return "stop";
      }
      t.spent += s.zincLookupCents;
      t.lookups += s.zincLookupCents;
      try {
        return await call();
      } catch (e) {
        if (e instanceof ZincError && e.kind === "unauthorized" && alerts) t.unauthorized = true;
        if (!(e instanceof ZincError && e.status === TOO_MANY_REQUESTS) || retry >= s.zinc429Retries) throw e;
        // No wait starts once the run, or the top-up's window, has ended.
        if (req.signal.aborted || !still()) return "stop";
        t.retries429++;
        await deps.sleep(s.zinc429WaitMs * 2 ** retry);
      }
    }
  };
  // When the run must be done: what both callers give its signal (ideaRunWorstMs; a round's tick
  // deadline is never sooner), so a top-up leaves the rank and the photos their time (T119).
  const runEnds = startedMs + ideaRunWorstMs(s.aiTimeoutMs, deps.zinc.http.timeoutMs, s.listLookupsMax, s.zincRequestsPerSecond);
  const ctx: JudgeContext = {
    budgetCents: plan.budgetCents,
    overBudgetPct: inputs.overBudgetPct,
    // Read once, when the run starts; an address saved meanwhile is caught by the re-price after saving.
    taxRateBps: inputs.taxRate.bps,
    occasionDate: plan.occasionDate,
    orderDate: plan.orderDate,
    excluded: new Set(inputs.excluded),
    maxTotalCents: inputs.round?.maxTotalCents ?? null,
    cardFees: inputs.cardFees,
  };

  // ─── the person's own list first (AC-27) ──
  const halt = () => {
    stopping = true;
  };
  const listed = await listPass(inputs.listGifts, { req, deps, s, ctx, runId, t, lookup, stopped: () => capped || stopping, halt });
  t.listKept = listed.length;

  // ─── the brainstorm, with some facts and either too few list gifts (AC-28) or room the list cap leaves (T105) ──
  let generated: Kept[] = [];
  const roomForAi = listed.length < s.listMin || listCap(s) < s.keepMax;
  const brainstormNeeded = roomForAi && inputs.facts.length > 0 && !capped && !req.signal.aborted;
  if (brainstormNeeded) {
    try {
      const r = await brainstormPass(inputs, plan, listed, { req, deps, s, ctx, runId, t, lookup, dropped, capped: () => capped, halt, runEnds });
      // List gifts that qualified are saved even when the cap or the deadline stopped the brainstorm (B1).
      if ("end" in r && listed.length === 0) return end(r.end);
      if ("kept" in r) generated = r.kept;
    } catch (e) {
      if (listed.length === 0) throw e;
      // Keep the list gifts. The failure is still reported in ideas.run.
      if (e instanceof AiError && e.costCents) paidAi(t, e.costCents);
      t.error = errorNote(e);
    }
  } else if (listed.length === 0) {
    if (req.signal.aborted) return end("deadline");
    if (capped) return end("cost_cap");
    return end("none");
  }

  // ─── photos, then save, list gifts ranked first (AC-17, AC-27) ──
  const kept = [...listed, ...generated];
  t.kept = kept.length;
  if (kept.length === 0) return end("none");
  // Each photo, cheapest first (T125): one already in hand (the search hit's, the list's or a kept
  // quote's), else the product's store page, read free, else Zinc's details, paid, as the last resort.
  // All of them run at once and share one window, the one Zinc timeout ideaRunWorstMs allows the
  // photos: a page read gets idea_page_photo_timeout_ms of it and Zinc's call only what's left, so
  // the run's worst case and deadline are unchanged.
  const photosEnd = deps.clock() + deps.zinc.http.timeoutMs;
  const pageTimeoutMs = Math.min(s.pagePhotoTimeoutMs, deps.zinc.http.timeoutMs);
  /**
   * The page at the link built from the store and id Zinc priced (IDEA_URL), never a person's own
   * link: the reader then only takes a photo from a page still on that store and naming that id.
   * The run stops waiting at the page timeout or the run's end, whatever the read is doing (a DNS
   * lookup can't be cut off). One ideas.page_photo per read: the store and a fixed outcome (E6).
   */
  const fromPage = async (retailer: ZincRetailer, productId: string): Promise<string | null> => {
    if (pageTimeoutMs <= 0 || req.signal.aborted || (retailer !== "amazon" && retailer !== "walmart")) return null;
    const stop = AbortSignal.any([req.signal, AbortSignal.timeout(pageTimeoutMs)]);
    const gaveUp = new Promise<{ ok: false; reason: string }>((resolve) =>
      stop.addEventListener("abort", () => resolve({ ok: false, reason: req.signal.aborted ? "stopped" : "timeout" }), { once: true }),
    );
    const read = deps
      .pagePhoto(IDEA_URL[retailer](productId), { timeoutMs: pageTimeoutMs, maxBytes: s.pageMaxBytes })
      .catch(() => ({ ok: false as const, reason: "error" }));
    const r = await Promise.race([read, gaveUp]);
    const found = r.ok && HTTPS.test(r.imageUrl) ? r.imageUrl : null;
    logEvent("ideas.page_photo", { run_id: runId, store: retailer, outcome: found !== null ? "found" : r.ok ? "no_photo" : r.reason });
    return found;
  };
  const fromZinc = async (retailer: ZincRetailer, productId: string, alerts: boolean): Promise<string | null> => {
    // Only while the run has room under its cap and the window has time; a skipped or failed call leaves no photo and keeps the idea.
    const left = photosEnd - deps.clock();
    if (t.spent + s.zincLookupCents > s.runMaxCents || left <= 0) return null;
    const signal = AbortSignal.any([req.signal, AbortSignal.timeout(left)]);
    try {
      const d = await lookup(
        () => productDetails(deps.zinc.http, deps.zinc.key, retailer, productId, signal),
        () => deps.clock() < photosEnd,
        alerts,
      );
      return d === "stop" || d === null || d.productId !== productId ? null : d.imageUrl;
    } catch {
      return null;
    }
  };
  const photo = async (k: Kept): Promise<string | null> => {
    if (k.idea.imageUrl !== null || k.photo === null) return k.idea.imageUrl;
    const page = await fromPage(k.photo.retailer, k.photo.productId);
    if (page !== null) {
      t.photosFromPage++;
      return page;
    }
    // A Walmart find's photo is part of the Walmart fallback: its errors never raise the key alert (T125).
    const zincPhoto = await fromZinc(k.photo.retailer, k.photo.productId, !(k.idea.source === "generated" && k.photo.retailer === "walmart"));
    if (zincPhoto !== null) t.photosFromZinc++;
    return zincPhoto;
  };
  const photos = await Promise.all(kept.map(photo));
  // A list gift's photo is kept with its quote, so a run that reuses the quote needs no photo lookup either (T123).
  await Promise.allSettled(
    kept.map(async (k, i) => {
      const url = photos[i];
      // https only, as the kept quote is read back (a plain http photo would make the row unreadable).
      if (k.quoteKey === undefined || k.photo === null || url === null || !HTTPS.test(url)) return;
      try {
        await store.setListQuotePhoto(k.quoteKey, url);
      } catch (e) {
        logEvent("ideas.list_quote_save_failed", { run_id: runId, ...errorFields(e) });
      }
    }),
  );
  const count = await store.save(
    runId,
    kept.map((k, i) => ({ ...k.idea, imageUrl: photos[i], rank: i + 1 })),
  );
  // The round ended during the run (its date changed, or the occasion was switched off). What it spent still counts.
  // Nothing failed, so a lookup lost to a vendor error doesn't make it a failed run.
  if (count < 0) {
    await store.finish(runId, "none", cents(t.spent));
    return { status: "none" };
  }
  // The run priced at the rate it read when it started. Re-reading it here would mean judging the
  // ideas again (the rate decides which are kept and over budget), so instead the person's ideas
  // are re-priced at their current address, catching one saved during the run. Never throws.
  await store.reprice(req.userId, req.personId);
  await store.finish(runId, "saved", cents(t.spent));
  return { status: "saved", count };
}

type Lookup = <T>(call: () => Promise<T>, still?: () => boolean, alerts?: boolean) => Promise<T | "stop">;
type PassDeps = { req: IdeaRequest; deps: IdeaDeps; s: IdeaSettings; ctx: JudgeContext; runId: string; lookup: Lookup };

/** An idea ready to save, but for its rank and a photo still to fetch (`photo`: where to ask). */
type Kept = {
  idea: Omit<SavedIdea, "rank">;
  photo: { retailer: ZincRetailer; productId: string } | null;
  /** The product's key (productKey) when it has a store and id, so an AI find of the same product isn't offered twice. */
  product: string | null;
  /** A list gift's reuse key (T123), when its quote is kept: the photo fetched for it is kept too. */
  quoteKey?: string;
};

const ON_THEIR_LIST = "On their list";
/** Idea photos are https only, as gift_ideas' check reads it (T83); local dev's http storage counts as none. */
const HTTPS = /^https:\/\//;

/** The most list gifts a run keeps (T105); at idea_keep_max the cap is off. */
const listCap = (s: IdeaSettings) => Math.min(s.listKeepMax, s.keepMax);

/**
 * A list gift's reuse key (T123): a SHA-256 of the product's route, so what's kept is per product,
 * shared by every run, and holds no link or handle. Whether the gift has a list price is part of
 * it: without one a checked store is never asked, so that answer can't stand for a priced gift.
 */
function quoteKey(route: Exclude<ListGiftRoute, { kind: "refused" }>, g: ListGift): string {
  const product =
    route.kind === "check"
      ? `check:${g.url}`
      : route.kind === "details" && route.retailer === "shopify"
        ? `details:shopify:${route.shop}:${route.productId}`
        : `${route.kind}:${route.retailer}:${route.productId}`;
  return createHash("sha256")
    .update(`${product}|${g.listPriceCents === null ? "unpriced" : "priced"}`)
    .digest("hex");
}

/** What's kept of a quote: never "stopped", and a checked store without the list's own price. */
function toCached(q: Exclude<ListGiftQuote, { kind: "stopped" }>): CachedListQuote {
  return q.kind === "listed" ? { kind: "listed" } : q;
}

/** A kept quote for this run: a checked store takes the list's price as it is now. */
function fromCached(q: CachedListQuote, listPriceCents: number | null): ListGiftQuote {
  if (q.kind !== "listed") return q;
  return listPriceCents === null ? { kind: "unsupported" } : { kind: "listed", priceCents: listPriceCents };
}

/**
 * The list pass (AC-27): each gift, in list order, priced through listGiftQuote and judged.
 * Gifts start one after another as soon as the one before has taken its first lookup, so their
 * lookups run at the rate limit rather than one reply at a time. It stops at
 * idea_list_lookups_max lookups, or once the list cap qualify. With the cap on (T105), gifts go in
 * batches of the cap less those qualified, so no lookup is paid for past the cap, and no batch
 * starts after the start window ideaRunWorstMs allows for. Every lookup is charged through the
 * run's `lookup`. Events carry the route and outcome only (E6): never the title or link.
 *
 * A quote looked up in the last list_quote_reuse_hours, by any run, is reused (T123): no Zinc call,
 * no charge, and it doesn't count toward idea_list_lookups_max, so past the max a gift with a kept
 * quote is still tried. It is still judged by this run (dates, budget, exclusions). A failed lookup
 * isn't kept. The kept quotes are read in one query before the pass.
 */
async function listPass(gifts: ListGift[], p: PassDeps & { t: Tally; stopped: () => boolean; halt: () => void }): Promise<Kept[]> {
  const { req, deps, s, ctx, runId, t, lookup } = p;
  let lookups = 0;
  let qualified = 0;
  const cap = listCap(s);
  const batched = cap < s.keepMax;
  const windowEnds = deps.clock() + listPassStartWindowMs(deps.zinc.http.timeoutMs, s.listLookupsMax, s.zincRequestsPerSecond);
  const enough = () => qualified >= cap;
  const noExclusions: JudgeContext = { ...ctx, excluded: new Set() };
  const reuse = s.listQuoteReuseHours > 0;
  // Each gift's reuse key, where it has a route Zinc can be asked about.
  const keys = gifts.map((g) => {
    const route = listGiftRoute(g.url, g.asin);
    return reuse && route.kind !== "refused" && storeName(g.url) !== null ? quoteKey(route, g) : undefined;
  });
  let kept = new Map<string, CachedListQuote>();
  const wanted = [...new Set(keys.filter((k) => k !== undefined))];
  if (wanted.length > 0) {
    try {
      kept = await deps.store.listQuotes(wanted, new Date(deps.clock() - s.listQuoteReuseHours * HOUR_MS));
    } catch (e) {
      // Reuse only saves money: without it every gift is looked up as before.
      logEvent("ideas.list_quote_read_failed", { run_id: runId, ...errorFields(e) });
    }
  }
  const reused = { hits: 0, lookedUp: 0 };

  const quoteOne = async (g: ListGift, reuseKey: string | undefined, entered: () => void): Promise<Kept | null> => {
    const route = listGiftRoute(g.url, g.asin);
    const routeName = route.kind === "check" ? "check" : route.kind === "refused" ? "amazon" : route.retailer;
    const note = (outcome: string, kind?: ZincErrorKind) =>
      logEvent("ideas.list_gift", { run_id: runId, route: routeName, outcome, ...(kind ? { kind } : {}) });
    // The list's own photo, when usable, saves a photo lookup (T106).
    const listPhoto = g.imageUrl !== null && HTTPS.test(g.imageUrl) ? g.imageUrl : null;
    const retailer = storeName(g.url);
    if (retailer === null) {
      note("unsupported");
      return null;
    }
    if (route.kind === "refused") {
      note(route.reason);
      return null;
    }
    const step: ZincStep = async <T>(call: () => Promise<T>): Promise<T | "stop"> => {
      if (lookups >= s.listLookupsMax || enough()) return "stop";
      lookups++;
      entered();
      return lookup(call, () => !enough());
    };
    const cached = reuseKey !== undefined ? kept.get(reuseKey) : undefined;
    try {
      let q: ListGiftQuote;
      if (cached !== undefined) {
        reused.hits++;
        q = fromCached(cached, g.listPriceCents);
      } else {
        // Counts the calls Zinc was really asked, so an answer given without one isn't kept.
        let asked = 0;
        const counted: ZincStep = (call) =>
          step(() => {
            asked++;
            return call();
          });
        q = await listGiftQuote(deps.zinc.http, deps.zinc.key, { url: g.url, asin: g.asin, listPriceCents: g.listPriceCents }, counted, s, req.signal);
        if (reuseKey !== undefined && asked > 0) reused.lookedUp++;
        if (reuseKey !== undefined && asked > 0 && q.kind !== "stopped") {
          try {
            await deps.store.saveListQuote(reuseKey, toCached(q), new Date(deps.clock()));
          } catch (e) {
            logEvent("ideas.list_quote_save_failed", { run_id: runId, ...errorFields(e) });
          }
        }
      }
      if (q.kind === "stopped" || q.kind === "unsupported" || q.kind === "no_offer") {
        note(q.kind);
        return null;
      }
      const planned = s.schedule.planningDeliveryDays;
      // Unknown delivery is judged as planning_delivery_days, as a gift Zinc can only check is.
      const offer: ZincOffer =
        q.kind === "listed"
          ? {
              offerId: null,
              priceCents: q.priceCents,
              shippingCents: 0,
              available: true,
              condition: "New",
              buyBox: false,
              firstParty: false,
              sellerName: null,
              handlingDaysMax: 0,
              deliveryDaysMin: planned,
              deliveryDaysMax: planned,
            }
          : q.deliveryKnown
            ? q.offer
            : { ...q.offer, handlingDaysMax: 0, deliveryDaysMin: planned, deliveryDaysMax: planned };
      // A product given or rejected isn't offered from the list either, Walmart's included (excluded is keyed by productKey).
      const key = route.kind === "offers" ? productKey(route.retailer, route.productId) : null;
      const v = judgeCandidate({ productId: key ?? g.itemId, offer }, key ? ctx : noExclusions, s.schedule);
      if (!v.keep) {
        note(v.reason);
        return null;
      }
      qualified++;
      note("kept");
      const productId = q.kind === "offer" ? q.productId : null;
      // The list's own photo first (T106): no lookup for it. Otherwise Zinc's, from a details reply or a kept quote.
      const imageUrl = listPhoto ?? (q.kind === "offer" ? q.imageUrl : null);
      return {
        idea: {
          title: g.name,
          retailer,
          productUrl: g.url,
          retailerProductId: productId,
          offerId: offer.offerId,
          sellerName: offer.sellerName,
          firstParty: offer.firstParty,
          priceCents: offer.priceCents,
          estShippingCents: offer.shippingCents,
          estTaxCents: taxCentsAt(offer.priceCents, ctx.taxRateBps),
          estTotalCents: v.totalCents,
          handlingDaysMax: offer.handlingDaysMax,
          deliveryDaysMin: offer.deliveryDaysMin,
          deliveryDaysMax: offer.deliveryDaysMax,
          arriveBy: v.arriveBy,
          reason: ON_THEIR_LIST,
          overBudget: v.fit === "over",
          imageUrl,
          source: "list",
          listItemId: g.itemId,
        },
        // The offers lookup has no photo: ask the product's details, unless the list or a kept quote has one. A details reply already said.
        photo: route.kind === "offers" && imageUrl === null ? { retailer: route.retailer, productId: route.productId } : null,
        product: key,
        ...(reuseKey !== undefined ? { quoteKey: reuseKey } : {}),
      };
    } catch (e) {
      if (e instanceof ZincError) {
        // The kind only: a Shopify path holds the product handle (E6).
        note("vendor_error", e.kind);
        t.vendorError ??= e;
        return null;
      }
      p.halt();
      throw e;
    }
  };

  const tasks: Promise<Kept | null>[] = [];
  let next = 0;
  const hit = (i: number) => {
    const k = keys[i];
    return k !== undefined && kept.has(k);
  };
  const more = () => {
    // Past idea_list_lookups_max only a gift with a kept quote starts (T123); it costs nothing.
    if (lookups >= s.listLookupsMax) while (next < gifts.length && !hit(next)) next++;
    return next < gifts.length && !enough() && !p.stopped() && !req.signal.aborted;
  };
  while (more()) {
    if (batched && deps.clock() >= windowEnds) break;
    const room = batched ? cap - qualified : Infinity;
    const batch: Promise<Kept | null>[] = [];
    while (batch.length < room && more()) {
      let release!: () => void;
      const entered = new Promise<void>((r) => (release = r));
      const i = next++;
      const task = quoteOne(gifts[i], keys[i], release).finally(release);
      // Awaited below with the rest; this only keeps an early failure from going unhandled meanwhile.
      task.catch(() => {});
      batch.push(task);
      await entered;
    }
    tasks.push(...batch);
    // Without the cap the one batch holds every gift started, as before.
    await Promise.allSettled(batch);
  }
  // Settled, not Promise.all: every call that started is counted before the run moves on.
  const settled = await Promise.allSettled(tasks);
  // One line a run (E6, E8): hits are Zinc charges saved; looked_up are gifts priced on Zinc.
  if (reuse) logEvent("ideas.list_quote_reuse", { run_id: runId, hits: reused.hits, looked_up: reused.lookedUp });
  const failure = settled.find((r) => r.status === "rejected");
  if (failure) throw failure.reason;
  return settled
    .map((r) => (r.status === "fulfilled" ? r.value : null))
    .filter((k): k is Kept => k !== null)
    .slice(0, cap);
}

/**
 * The brainstorm (ALL-27): ask the AI, look each candidate up on Zinc and judge it. A run that
 * would keep fewer than idea_keep_min brainstorms again for the open slots (T119), up to
 * idea_topup_rounds_max times, while time and the cap allow. Then one rank over everything found,
 * keeping up to idea_keep_max less the list gifts already kept. Returns the ideas to save, or how
 * the run ends when it has none.
 */
async function brainstormPass(
  inputs: IdeaInputs,
  plan: Plan,
  listed: Kept[],
  p: PassDeps & {
    t: Tally;
    dropped: (reason: DropReason, kind?: ZincErrorKind, notFound?: NotFound) => void;
    capped: () => boolean;
    halt: () => void;
    /** When the run must be done (clock ms). */
    runEnds: number;
  },
): Promise<{ kept: Kept[] } | { end: RunEnd }> {
  const { req, deps, s, ctx, runId, t, lookup, dropped } = p;
  const { store } = deps;
  // After start, so a failure here is a counted, failed run (retried, then no_ideas) rather than a silent round.
  const prices = await gatewayPrices(deps.gateway, AI_MODELS.ideas, req.signal);

  // ─── brainstorm ── names (AC-21), contact details (ALL-134) and list gift titles never reach the AI (T42) ──
  const names = inputs.names;
  // Contacts first: "12 Harris Rd" would become "12 them Rd" if names went first.
  const forAi = (text: string) => redactNames(stripContactDetails(text), names);
  const relationship = relationshipLabel(inputs.relationship).toLowerCase();
  const facts = inputs.facts.map((f) => forAi(`${f.category}: ${f.value}${f.source === "capture" ? " (captured)" : ""}`));
  // An AI call cut off mid-way may have spent, but no reply says how much: the run's cost is then
  // unknown. An AiError says so itself: a refusal, or a reply we priced, is known even if the signal fired.
  const ai = async <T>(call: (signal: AbortSignal) => Promise<T>, until: AbortSignal = req.signal): Promise<T> => {
    const signal = AbortSignal.any([until, AbortSignal.timeout(s.aiTimeoutMs)]);
    try {
      return await call(signal);
    } catch (e) {
      if (e instanceof AiError ? e.maybeSpent : signal.aborted) t.costUnknown = true;
      throw e;
    }
  };
  // After "Too pricey", the search stays under the cheapest rejected idea's total (AC-12).
  const budgetCents =
    ctx.maxTotalCents === null ? plan.budgetCents : Math.min(plan.budgetCents ?? ctx.maxTotalCents, ctx.maxTotalCents);
  // Only as many candidates as the open slots need (T112), so a run filling 2 slots doesn't pay to look up 8.
  const room = s.keepMax - listed.length;
  const asked = candidateCount(room, s);
  // Settings that ask for none (both at 0) don't pay for a brainstorm told to propose nothing.
  if (asked < 1) return { end: "none" };

  const found: Found[] = [];
  const drops: Drop[] = [];
  // A product already kept from the list isn't offered twice.
  const products = new Set<string>(listed.map((k) => k.product).filter((key) => key !== null));
  // Every candidate title the AI has proposed in this run, so a top-up doesn't propose it again.
  const tried: string[] = [];
  // Candidate ids run on across brainstorms, so the one rank tells every candidate apart.
  let nextId = 1;

  /**
   * One brainstorm of `count` candidates, each looked up through `look` and judged, adding to
   * `found` and `drops`. `until` ends its AI and Zinc calls. Returns what the brainstorm cost.
   */
  const pass = async (count: number, until: AbortSignal, look: Lookup): Promise<number> => {
    t.asked += count;
    const b = await ai(
      (signal) =>
        brainstorm(
          deps.gateway,
          {
            relationship,
            occasion: plan.occasion,
            budgetCents,
            facts,
            // The tried titles are the AI's own words from redacted input, but go through the same filter.
            avoidTitles: [...inputs.avoidTitles, ...tried].map(forAi),
          },
          { candidates: count, maxSearches: s.maxSearches, maxTokens: s.aiMaxTokens, overBudgetPct: inputs.overBudgetPct, prices, signal },
        ),
      until,
    );
    paidAi(t, b.costCents);
    t.returned += b.candidates.length;
    // A reply with more than were asked for doesn't buy more lookups.
    const candidates = b.candidates.slice(0, count).map((c) => ({ ...c, id: `c${nextId++}` }));
    tried.push(...candidates.map((c) => c.title));
    t.candidates += candidates.length;
    t.stage = "brainstormed";
    await store.progress(runId, "brainstormed", cents(t.spent));

    const searchable = candidates.filter((c) => {
      if (!mentionsName(c.search, names)) return true;
      dropped("names");
      return false;
    });

    // ─── resolve, all candidates at once (B2), capped by cost and rate ──
    /** Prices a hit at its store and judges it, as every find is: the same budget, dates and exclusions. */
    const price = async (c: IdeaCandidate, retailer: SearchRetailer, hit: ZincHit): Promise<Resolved> => {
      // Walmart's calls never raise the key alert (T125): only Amazon's answer says whether the key works.
      const offers = await look(() => productOffers(deps.zinc.http, deps.zinc.key, retailer, hit.productId, s, until), undefined, retailer === "amazon");
      if (offers === "stop") return { stopped: true };
      const offer = pickOffer(offers);
      if (!offer) return { drop: "unavailable" };
      const v = judgeCandidate({ productId: productKey(retailer, hit.productId), offer }, ctx, s.schedule);
      if (!v.keep) return { drop: v.reason };
      return { found: { c, retailer, hit, offer, totalCents: v.totalCents, fit: v.fit, arriveBy: v.arriveBy } };
    };
    /**
     * The Walmart fallback (T124): one search, then the brand's hit priced like an Amazon one.
     * `amazonMiss` is what Amazon's search came to. Logs one ideas.walmart_fallback: the outcome and
     * Walmart's hit count only (E6). Amazon answered, so a Walmart error drops the candidate as
     * not_found, not vendor_error: it never fails the run or raises the key alert (T125).
     */
    const walmart = async (c: IdeaCandidate, amazonMiss: NotFound): Promise<Resolved> => {
      const note = (outcome: string, hits: number | null, err?: ZincError) =>
        logEvent("ideas.walmart_fallback", { run_id: runId, outcome, hits, ...(err ? { kind: err.kind, status: err.status } : {}) });
      let hits: number | null = null;
      let asked = false;
      try {
        // Counted once Zinc is really asked (past the cap and rate checks), however many 429 retries it takes.
        const found = await look(
          () => {
            if (!asked) t.walmartSearches++;
            asked = true;
            return searchProducts(deps.zinc.http, deps.zinc.key, c.search, until, "walmart");
          },
          undefined,
          false,
        );
        if (found === "stop") {
          note("stopped", null);
          return { stopped: true };
        }
        hits = found.length;
        const hit = matchHit(found, c.brand);
        const r: Resolved = hit ? await price(c, "walmart", hit) : { drop: "not_found", notFound: { ...amazonMiss, walmart_hits: hits } };
        if ("found" in r) t.walmartFinds++;
        note("found" in r ? "found" : "stopped" in r ? "stopped" : r.drop, hits);
        return r;
      } catch (e) {
        if (!(e instanceof ZincError)) throw e;
        // A lookup cut off by a top-up's window wasn't Zinc's failure: resolveOne stops it as before.
        if (until.aborted && !req.signal.aborted) {
          note("stopped", hits, e);
          throw e;
        }
        // Cut off by the run's own end: not Walmart's failure, so not counted as one.
        note(req.signal.aborted ? "stopped" : "error", hits, e);
        return { drop: "not_found", notFound: { ...amazonMiss, ...(hits !== null ? { walmart_hits: hits } : {}) } };
      }
    };
    const resolveOne = async (c: IdeaCandidate): Promise<Resolved> => {
      try {
        const hits = await look(() => searchProducts(deps.zinc.http, deps.zinc.key, c.search, until));
        if (hits === "stop") return { stopped: true };
        const hit = matchHit(hits, c.brand);
        if (hit) return await price(c, "amazon", hit);
        // Counts only, to tell "Zinc found nothing" from "found things, none of the brand" and from
        // "found the brand, but only accessories or dupes" (E6).
        const lookAlikes = hits.filter((h) => brandOnTitle(h.title, c.brand) === "look_alike").length;
        const notFound: NotFound = { hits: hits.length, brand_mismatch: hits.length > 0, look_alikes: lookAlikes };
        if (!s.walmartFallback) return { drop: "not_found", notFound };
        // Amazon has no hit naming the brand: one Walmart search, through the same cap and rate as every lookup (T124).
        return await walmart(c, notFound);
      } catch (e) {
        // A lookup a top-up's window cut off was stopped by us, not lost to Zinc: it mustn't turn
        // a run that found nothing into a failed one that tries again (T68).
        if (e instanceof ZincError && until.aborted && !req.signal.aborted) return { stopped: true };
        if (e instanceof ZincError) {
          t.vendorError ??= e;
          return { drop: "vendor_error", error: e };
        }
        p.halt();
        throw e;
      }
    };
    // Settled, not Promise.all: every call that started is counted before the run can finish.
    const settled = await Promise.allSettled(searchable.map(resolveOne));
    const failure = settled.find((r) => r.status === "rejected");
    if (failure) throw failure.reason;
    for (const one of settled) {
      if (one.status !== "fulfilled") continue;
      const r = one.value;
      // Two searches can land on one product, in one brainstorm or across two; it's saved once (the first candidate keeps it).
      if ("found" in r && products.has(productKey(r.found.retailer, r.found.hit.productId))) {
        drops.push({ drop: "duplicate" });
        dropped("duplicate");
      } else if ("found" in r) {
        products.add(productKey(r.found.retailer, r.found.hit.productId));
        found.push(r.found);
      } else if ("drop" in r) {
        drops.push(r);
        dropped(r.drop, r.error?.kind, r.notFound);
      }
    }
    t.resolved = found.length;
    t.stage = "resolved";
    await store.progress(runId, "resolved", cents(t.spent));
    return b.costCents;
  };

  let lastCents = await pass(asked, req.signal, lookup);
  if (req.signal.aborted) return { end: "deadline" };
  if (p.capped()) return { end: "cost_cap" };
  // Every lookup lost to Zinc: a top-up would pay for a brainstorm whose lookups go the same way.
  if (found.length === 0 && drops.length > 0 && drops.every((d) => d.drop === "vendor_error")) {
    t.error = errorNote(drops[0].error);
    return { end: "failed" };
  }
  const firstFound = found.length;

  // ─── the rank's input and worst cost, for any set of finds ──
  const rankInputFor = (fs: Found[]) => ({
    relationship,
    facts,
    options: fs.map((f) => ({ id: f.c.id, title: redactNames(f.hit.title, names), totalCents: f.totalCents, fit: f.fit })),
  });
  const rankWorst = (fs: Found[]) => rankWorstCents(prices, s.aiMaxTokens, rankInputTokensMax(rankInputFor(fs), s));

  // ─── top up a short run (T119) ──
  // The top-up stops one AI timeout (the rank) and one Zinc timeout (the photos) before the run's
  // end, so what it found can still be ranked and saved however slow it is.
  const topUpEnds = p.runEnds - s.aiTimeoutMs - deps.zinc.http.timeoutMs;
  for (let n = 0; n < s.topUpRoundsMax; n++) {
    const likely = likelyKept(found, room);
    if (listed.length + likely >= s.keepMin) break;
    const left = topUpEnds - deps.clock();
    if (left < s.topUpMinMs) {
      t.topUpSkipped = "time";
      break;
    }
    // The brainstorm's cost isn't known before it's made (its searches feed it input), so the last
    // one's is the guess; the rank's worst case is kept free throughout.
    const reserve = rankWorst(found);
    if (t.spent + lastCents + reserve > s.runMaxCents) {
      t.topUpSkipped = "cost";
      break;
    }
    const until = AbortSignal.any([req.signal, AbortSignal.timeout(left)]);
    const look: Lookup = (call, still = () => true, alerts = true) =>
      lookup(call, () => still() && !until.aborted && deps.clock() < topUpEnds && t.spent + s.zincLookupCents + reserve <= s.runMaxCents, alerts);
    t.topUps++;
    try {
      lastCents = await pass(candidateCount(room - likely, s), until, look);
    } catch (e) {
      // The run's own end, or no AI credit (the rank would fail too), ends the run as before.
      if (req.signal.aborted || (e instanceof AiError && e.kind === "no_credit")) throw e;
      // The top-up cut off at its window, or an AI failure: keep what the run found. Anything else is a bug.
      if (!(e instanceof AiError) && !until.aborted) throw e;
      if (e instanceof AiError && e.costCents) paidAi(t, e.costCents);
      t.error = errorNote(e);
      break;
    }
    if (req.signal.aborted) return { end: "deadline" };
  }
  if (found.length === 0) return { end: "none" };

  // ─── rank once over everything, only if its worst case fits under the cap (S3) ──
  // Should the top-up's finds make the rank too dear, rank the first brainstorm's alone.
  const options = canAffordRank(t.spent, rankWorst(found), s.runMaxCents) || firstFound === 0 ? found : found.slice(0, firstFound);
  const byId = new Map(found.map((f) => [f.c.id, f]));
  let order: { id: string; reason: string }[];
  if (canAffordRank(t.spent, rankWorst(options), s.runMaxCents)) {
    const rankInput = rankInputFor(options);
    const rankOnce = (attempt: number) =>
      ai((signal) => rank(deps.gateway, rankInput, { maxTokens: s.aiMaxTokens, keepMin: s.keepMin, keepMax: s.keepMax, prices, signal })).catch(
        (e: unknown) => {
          // Why the reply couldn't be read, in tokens and numbers only (E6): a cut-off reply says
          // max_tokens; prose instead of JSON says no_json.
          if (e instanceof AiError && e.detail) {
            const { stopReason, length, kind } = e.detail;
            logEvent("ideas.rank_unreadable", { ...ids(req, runId), attempt, stop_reason: stopReason, length, kind });
          }
          throw e;
        },
      );
    let r: Awaited<ReturnType<typeof rankOnce>>;
    try {
      r = await rankOnce(1);
    } catch (e) {
      // A paid reply we couldn't read is tried once more, only if the cap still holds a second
      // rank's worst case once the first is paid for (S3), and a full AI timeout still leaves the
      // photos their time, as for the top-up (T119). A reply cut off at max_tokens would be cut off
      // again, so it isn't retried. Anything else, or a second unreadable reply, fails the run as
      // before; runIdeas pays for the reply that ended it.
      const paid = e instanceof AiError && e.kind === "malformed" && e.detail?.stopReason !== "max_tokens" ? e.costCents : undefined;
      const inTime = !req.signal.aborted && deps.clock() <= topUpEnds;
      if (paid === undefined || !inTime || !canAffordRank(t.spent + paid, rankWorst(options), s.runMaxCents)) throw e;
      paidAi(t, paid);
      r = await rankOnce(2);
    }
    paidAi(t, r.costCents);
    t.stage = "ranked";
    await store.progress(runId, "ranked", cents(t.spent));
    order = r.order;
  } else if (t.topUps > 0) {
    // The top-up's brainstorm cost more than the last one, which was its guess, and left no room
    // for the rank. Rather than lose what the run found, keep it in the order found, each with the
    // brainstorm's own reason for it (T119).
    t.unranked = true;
    order = found.map((f) => ({ id: f.c.id, reason: f.c.why }));
  } else {
    return { end: "cost_cap" };
  }

  // ─── the sensitive-trait filter, then keep (S4, AC-1) ──
  const seen = new Set<string>();
  const ranked: (Found & { reason: string })[] = [];
  for (const { id, reason } of order) {
    const f = byId.get(id);
    if (!f || seen.has(id)) continue;
    seen.add(id);
    if (isSensitive(f.hit.title) || isSensitive(f.c.title) || isSensitive(reason)) {
      dropped("sensitive");
      continue;
    }
    ranked.push({ ...f, reason });
  }
  const kept = keepIdeas(ranked, Math.max(0, s.keepMax - listed.length));
  if (kept.length === 0) return { end: "none" };
  return { kept: kept.map((k) => toKept(k, ctx.taxRateBps)) };
}

/**
 * How many candidates to ask for (T112): idea_candidates_per_open_slot for each slot the list gifts
 * left open, at least idea_candidates_min and at most idea_candidates.
 */
function candidateCount(openSlots: number, s: IdeaSettings): number {
  return Math.min(s.candidates, Math.max(s.candidatesMin, openSlots * s.candidatesPerOpenSlot));
}

/**
 * How many of these finds keepIdeas would keep in `room` slots if the rank kept them all: those
 * within budget up to the room, plus one over. The rank may drop some; this is the best guess
 * before it, for deciding a top-up (T119).
 */
function likelyKept(found: Found[], room: number): number {
  const within = found.filter((f) => f.fit === "within").length;
  return Math.min(within, Math.max(0, room)) + (found.some((f) => f.fit === "over") ? 1 : 0);
}

/** The tax is the same judgeCandidate put in the total: the person's rate, on the price alone. */
function toKept(k: Found & { reason: string }, taxRateBps: number): Kept {
  const { offer, retailer } = k;
  return {
    idea: {
      title: k.hit.title,
      // Zinc's own name ("amazon", "walmart"): a re-quote routes an AI idea by it (purchase/replace.ts).
      retailer,
      productUrl: IDEA_URL[retailer](k.hit.productId),
      retailerProductId: k.hit.productId,
      offerId: offer.offerId,
      sellerName: offer.sellerName,
      firstParty: offer.firstParty,
      priceCents: offer.priceCents,
      estShippingCents: offer.shippingCents,
      estTaxCents: taxCentsAt(offer.priceCents, taxRateBps),
      estTotalCents: k.totalCents,
      handlingDaysMax: offer.handlingDaysMax,
      deliveryDaysMin: offer.deliveryDaysMin,
      deliveryDaysMax: offer.deliveryDaysMax,
      arriveBy: k.arriveBy,
      reason: k.reason,
      overBudget: k.fit === "over",
      // The search hit's photo when it has one; otherwise the store page's, then one details call, before saving (T125).
      imageUrl: k.hit.imageUrl ?? null,
      source: "generated",
      listItemId: null,
    },
    photo: { retailer, productId: k.hit.productId },
    product: productKey(retailer, k.hit.productId),
  };
}

/**
 * Which occasion, budget and dates a run judges against. A round uses its own,
 * with its deadline as the order date. On demand uses the next occasion an
 * order today can still reach, with its budget in T73's order; with none, the
 * base or default budget and no arrival check.
 */
type Plan = { occasion: string | null; occasionDate: CalendarDate | null; orderDate: CalendarDate; budgetCents: number | null };

function occasionPlan(inputs: IdeaInputs, today: CalendarDate, s: ScheduleSettings): Plan {
  const label = (kind: string) => kind.replaceAll("_", " ");
  if (inputs.round) {
    return {
      occasion: label(inputs.round.occasion),
      occasionDate: inputs.round.occasionDate,
      orderDate: inputs.round.shipByDeadline,
      budgetCents: inputs.round.budgetCents,
    };
  }
  const dated = inputs.occasions.map((o) => ({ date: nextOccurrence(o.rule, today), ownBudgetCents: o.ownBudgetCents, kind: o.rule.kind }));
  const picked = onDemandOccasion(dated, today, s);
  const next = dated.find((d) => d === picked) ?? null;
  return {
    occasion: next ? label(next.kind) : null,
    occasionDate: next?.date ?? null,
    orderDate: today,
    budgetCents: appliedBudget(next?.ownBudgetCents ?? null, inputs.baseBudgetCents, inputs.defaultBudgetCents),
  };
}

/**
 * Spaces calls at least 1000 / perSecond ms apart, so a fractional rate holds too
 * (a share of Zinc's rate, ALL-125). Callers wait their turn in order.
 */
function limiter(perSecond: number, clock: () => number, sleep: (ms: number) => Promise<void>): () => Promise<void> {
  const gap = SECOND_MS / perSecond;
  let last: number | null = null;
  let queue: Promise<void> = Promise.resolve();
  return () => {
    const turn = queue.then(async () => {
      if (last !== null) {
        const wait = last + gap - clock();
        if (wait > 0) await sleep(Math.ceil(wait));
      }
      last = clock();
    });
    // One caller's failure mustn't decide the others' turns; the run's own stop flag does that.
    queue = turn.catch(() => {});
    return turn;
  };
}
