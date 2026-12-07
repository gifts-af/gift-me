// One idea run (ALL-27 Task 6) with an in-memory store and fake Gateway and Zinc servers.
// Nothing here reaches a real vendor: both are plain fetch fakes (E5, no money while testing).
import type { ScheduleSettings } from "@gifts-af/core";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AI_MODELS } from "@/lib/ai/models";
import type { Cost } from "../costs/record";
import type { IdeaDeps, IdeaRequest } from "../ideas/run";
import type { CachedListQuote, IdeaInputs, IdeaRefusal, IdeaSettings, IdeaStore, ListGift, RunEnd, RunStage, SavedIdea } from "../ideas/store";

// The run names a list gift's store with the lists product's storeName (T19), whose index is server-only.
vi.mock("server-only", () => ({}));
const { runIdeas } = await import("../ideas/run");
const { ideaRefusal } = await import("../ideas/store");

const SCHEDULE: ScheduleSettings = {
  planningDeliveryDays: 7,
  safetyBufferDays: 2,
  roundLeadDays: 28,
  reminder1AfterHeadsUpDays: 5,
  reminder2BeforeDeadlineDays: 7,
  finalNoticeBeforeDeadlineDays: 2,
  fastestDaysToArrive: 1,
  holdReminderDays: 7,
  holdFinalDays: 2,
};

const settings = (o: Partial<IdeaSettings> = {}): IdeaSettings => ({
  enabled: true,
  candidates: 8,
  candidatesPerOpenSlot: 3,
  candidatesMin: 3,
  maxSearches: 3,
  aiMaxTokens: 6000,
  aiTimeoutMs: 60000,
  keepMin: 3,
  keepMax: 5,
  runMaxCents: 100,
  zincLookupCents: 1,
  zincRequestsPerSecond: 10,
  amazonFreeShippingFromCents: 0,
  amazonShippingCents: 699,
  walmartFreeShippingFromCents: 0,
  walmartShippingCents: 699,
  // The page read is faked per test (`pagePhoto` below finds nothing unless a test sets a page).
  pagePhotoTimeoutMs: 5000,
  pageMaxBytes: 5_000_000,
  listLookupsMax: 10,
  listMin: 3,
  listKeepMax: 5,
  // Off here, so the tests above each feature's own describe see one brainstorm and no retry;
  // the top-up and 429 tests turn them on.
  topUpRoundsMax: 0,
  topUpMinMs: 90000,
  zinc429Retries: 0,
  zinc429WaitMs: 1000,
  // Off here, so each test above its own describe sees every list gift looked up.
  listQuoteReuseHours: 0,
  // Off here, so a test above its own describe sees an Amazon miss dropped with no Walmart search.
  walmartFallback: false,
  schedule: SCHEDULE,
  ...o,
});

const fact = (value: string) => ({ id: `f-${value}`, category: "interest" as const, value, source: "question", sourceId: null, confirmed: true });

const inputs = (o: Partial<IdeaInputs> = {}): IdeaInputs => ({
  relationship: "father",
  names: ["Smith", "Bob", "Jim"],
  facts: [fact("Bob loves fishing")],
  excluded: [],
  avoidTitles: [],
  overBudgetPct: 15,
  round: null,
  occasions: [{ rule: { kind: "birthday", month: 12, day: 20 }, ownBudgetCents: 3000 }],
  baseBudgetCents: null,
  defaultBudgetCents: null,
  listGifts: [],
  // No fees, so a budget judges the goods alone and the math reads in round numbers; the fee's own test sets real ones.
  cardFees: { marginCents: 0, zincFeeCents: 0, cardFeeBps: 0, cardFeeFixedCents: 0 },
  taxRate: { bps: 800, source: "flat" },
  ...o,
});

class FakeStore implements IdeaStore {
  s = settings();
  paid = true;
  in: IdeaInputs | null = inputs();
  refusal: IdeaRefusal | null = null;
  started: { personId: string; now: Date }[] = [];
  progressed: { stage: RunStage; cost: number }[] = [];
  finished: { outcome: RunEnd; cost: number }[] = [];
  saved: SavedIdea[] = [];
  repriced: { userId: string; personId: string }[] = [];
  async settings() {
    return this.s;
  }
  async hasPaidFeatures() {
    return this.paid;
  }
  async inputs() {
    return this.in;
  }
  async start(req: { personId: string }, now: Date) {
    if (this.refusal) return { refused: this.refusal };
    this.started.push({ personId: req.personId, now });
    return { runId: "run-1" };
  }
  async progress(_runId: string, stage: RunStage, cost: number) {
    this.progressed.push({ stage, cost });
  }
  async finish(_runId: string, outcome: RunEnd, cost: number) {
    this.finished.push({ outcome, cost });
  }
  /** The round ended during the run: save_ideas says -1. */
  ended = false;
  async save(_runId: string, ideas: SavedIdea[]) {
    if (this.ended) return -1;
    this.saved = ideas;
    return ideas.length;
  }
  async reprice(userId: string, personId: string) {
    this.repriced.push({ userId, personId });
  }
  /** Reused list gift quotes by key, with when each was looked up. */
  quotes = new Map<string, { quote: CachedListQuote; at: number }>();
  /** The kept-quote calls that throw, as the database being down would. */
  quotesFail = new Set<"read" | "save" | "photo">();
  quoteReads = 0;
  async listQuotes(keys: string[], since: Date) {
    this.quoteReads++;
    if (this.quotesFail.has("read")) throw new Error("db down");
    const out = new Map<string, CachedListQuote>();
    for (const key of keys) {
      const row = this.quotes.get(key);
      if (row && row.at >= since.getTime()) out.set(key, row.quote);
    }
    return out;
  }
  async saveListQuote(key: string, quote: CachedListQuote, at: Date) {
    if (this.quotesFail.has("save")) throw new Error("db down");
    this.quotes.set(key, { quote, at: at.getTime() });
  }
  async setListQuotePhoto(key: string, imageUrl: string) {
    if (this.quotesFail.has("photo")) throw new Error("db down");
    const row = this.quotes.get(key);
    if (row?.quote.kind === "offer") row.quote = { ...row.quote, imageUrl };
  }
}

type Idea = { title: string; search: string; brand: string | null; why: string };
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });

/** A fake Gateway: free prices, a brainstorm (the call with tools) and a rank. */
class FakeGateway {
  ideas: Idea[] = [];
  bodies: { system: string; content: string; tools: boolean }[] = [];
  brainstormUsage = { input_tokens: 1000, output_tokens: 1000, server_tool_use: { web_search_requests: 3 } };
  reasons: Record<string, string> = {};
  /** The call the Gateway answers with 402, out of credit. */
  outOfCredit: "brainstorm" | "rank" | null = null;
  /** Each brainstorm's ideas in turn, for a run that tops up; once used up, `ideas`. */
  brainstorms: Idea[][] = [];
  /** Called as each brainstorm arrives, with its number from 1. */
  onBrainstorm: ((n: number) => void) | null = null;
  get brainstormCount() {
    return this.bodies.filter((b) => b.tools).length;
  }
  get rankCount() {
    return this.bodies.filter((b) => !b.tools).length;
  }
  fetch = (async (url: string, init?: RequestInit) => {
    if (url.endsWith("/v1/models")) {
      // 0.001¢ an input token, 0.01¢ an output token, 1¢ a search.
      return json({ data: [{ id: AI_MODELS.ideas, pricing: { input: "0.00001", output: "0.0001", web_search: "10" } }] });
    }
    const body = JSON.parse(String(init?.body));
    const content = body.messages[0].content as string;
    this.bodies.push({ system: body.system, content, tools: Boolean(body.tools) });
    if (this.outOfCredit === (body.tools ? "brainstorm" : "rank")) {
      return json({ error: { type: "insufficient_funds", message: "team-secret has $0.00 left" } }, 402);
    }
    if (body.tools) {
      this.onBrainstorm?.(this.brainstormCount);
      const ideas = this.brainstorms.shift() ?? this.ideas;
      return json({ content: [{ type: "text", text: JSON.stringify({ ideas }) }], usage: this.brainstormUsage });
    }
    const ids = [...content.matchAll(/- id (c\d+):/g)].map((m) => m[1]);
    const order = ids.map((id) => ({ id, reason: this.reasons[id] ?? `Reason for ${id}` }));
    return json({ content: [{ type: "text", text: JSON.stringify({ order }) }], usage: { input_tokens: 500, output_tokens: 200 } });
  }) as typeof fetch;
  get messages() {
    return this.bodies.length;
  }
}

type RawOffer = Record<string, unknown>;
const rawOffer = (o: RawOffer = {}): RawOffer => ({
  offer_id: "offer",
  price: 2000,
  available: true,
  condition: "New",
  buy_box_winner: true,
  seller: { name: "Amazon", first_party: true },
  handling_days: { max: 1 },
  shipping_options: [{ price: 500, delivery_days: { min: 2, max: 4 } }],
  ...o,
});

type ZincKind = "search" | "offers" | "details" | "check";
type RawHit = { product_id: string; title: string; price: number; image?: string | null };

/**
 * A fake Zinc: search by query (Amazon's in `search`, Walmart's in `walmartSearch`, where an
 * unknown query finds nothing), offers and details by product id, the store check by URL;
 * a number is an error status.
 */
class FakeZinc {
  search = new Map<string, RawHit[] | number>();
  walmartSearch = new Map<string, RawHit[] | number>();
  offers = new Map<string, RawOffer[] | number>();
  details = new Map<string, Record<string, unknown> | number>();
  orderable = new Set<string>();
  calls: { kind: ZincKind; at: number; target: string; retailer: string | null }[] = [];
  onCall: ((kind: ZincKind) => Promise<void> | void) | null = null;
  /** Error statuses a target answers first, one per call, before its usual reply. */
  first = new Map<string, number[]>();
  /** Targets that never answer: the call ends only when its signal aborts, as a real fetch does. */
  hang = new Set<string>();
  constructor(private now: () => number) {}
  fetch = (async (input: string, init?: RequestInit) => {
    const url = new URL(input);
    const parts = url.pathname.split("/");
    const kind: ZincKind =
      url.pathname === "/products/search"
        ? "search"
        : url.pathname === "/retailers/check"
          ? "check"
          : parts[3] === "offers"
            ? "offers"
            : "details";
    const target =
      kind === "search" ? url.searchParams.get("query")! : kind === "check" ? url.searchParams.get("url")! : decodeURIComponent(parts[2]);
    this.calls.push({ kind, at: this.now(), target, retailer: url.searchParams.get("retailer") });
    await this.onCall?.(kind);
    if (this.hang.has(target)) {
      await new Promise((_, reject) => init?.signal?.addEventListener("abort", () => reject(new DOMException("aborted", "AbortError"))));
    }
    if (kind === "check") return json({ orderable: this.orderable.has(target) });
    const early = this.first.get(target)?.shift();
    if (early !== undefined) return json({ error: { code: "x" } }, early);
    const walmart = kind === "search" && url.searchParams.get("retailer") === "walmart";
    const reply = walmart ? (this.walmartSearch.get(target) ?? []) : kind === "search" ? this.search.get(target) : kind === "offers" ? this.offers.get(target) : this.details.get(target);
    if (reply === undefined) return json({ error: { code: "not_found" } }, 404);
    if (typeof reply === "number") return json({ error: { code: "x" } }, reply);
    return json(kind === "search" ? { results: reply } : kind === "offers" ? { offers: reply } : reply);
  }) as typeof fetch;
  count(kind: ZincKind) {
    return this.calls.filter((c) => c.kind === kind).length;
  }
}

/** n candidates c1..cn: search "thing i", product Pi titled "Acme thing i", priced as given. */
function world(prices: number[], o: { zinc: FakeZinc; gateway: FakeGateway }) {
  o.gateway.ideas = prices.map((_, i) => ({ title: `Idea ${i + 1}`, search: `Acme thing ${i + 1}`, brand: "Acme", why: "fits" }));
  prices.forEach((price, i) => {
    o.zinc.search.set(`Acme thing ${i + 1}`, [
      { product_id: `P${i + 1}`, title: `Acme thing ${i + 1}`, price, image: `https://img.test/P${i + 1}.jpg` },
    ]);
    o.zinc.offers.set(`P${i + 1}`, [rawOffer({ offer_id: `offer-${i + 1}`, price })]);
  });
}

let t: number;
let store: FakeStore;
let gateway: FakeGateway;
let zinc: FakeZinc;
let log: ReturnType<typeof vi.spyOn>;
let costs: Cost[];
/** The fake store page reader: each product link's photo, a throw, or "hang" (never answers); no entry reads as no product page. */
let pages: Map<string, string | Error>;
let pageReads: { url: string; timeoutMs: number; maxBytes: number }[];
/** Runs inside each page read, e.g. to move the clock as a slow page would. */
let pageWait: (() => Promise<void> | void) | null;

const req = (o: Partial<IdeaRequest> = {}): IdeaRequest => ({
  userId: "user-1",
  personId: "person-1",
  roundId: null,
  signal: new AbortController().signal,
  ...o,
});

const deps = (): IdeaDeps => ({
  store,
  gateway: { base: "https://gateway.test", apiKey: "gw-key", fetch: gateway.fetch },
  zinc: { http: { base: "https://zinc.test", timeoutMs: 15000, fetch: zinc.fetch }, key: "zinc-key" },
  today: "2026-11-17",
  clock: () => t,
  sleep: async (ms) => {
    t += ms;
  },
  recordCost: async (cost) => {
    costs.push(cost);
  },
  pagePhoto: async (url, limits) => {
    pageReads.push({ url, ...limits });
    await pageWait?.();
    const page = pages.get(url);
    if (page instanceof Error) throw page;
    if (page === "hang") return new Promise(() => {});
    return page === undefined ? { ok: false, reason: "not_product" } : { ok: true, imageUrl: page };
  },
});

const lines = (): string[] => log.mock.calls.map((c: unknown[]) => String(c[0]));
const events = (): Record<string, unknown>[] =>
  lines()
    .map((l) => {
      try {
        return JSON.parse(l) as Record<string, unknown>;
      } catch {
        return null;
      }
    })
    .filter((e): e is Record<string, unknown> => e !== null);
const event = (name: string) => events().find((e) => e.event === name);

beforeEach(() => {
  t = 1_000_000;
  store = new FakeStore();
  gateway = new FakeGateway();
  zinc = new FakeZinc(() => t);
  costs = [];
  pages = new Map();
  pageReads = [];
  pageWait = null;
  log = vi.spyOn(console, "log").mockImplementation(() => {});
});
afterEach(() => {
  log.mockRestore();
});

describe("runIdeas: nothing spent", () => {
  it("off spends nothing and starts no run", async () => {
    store.s = settings({ enabled: false });
    world([2000], { zinc, gateway });
    expect(await runIdeas(req(), deps())).toEqual({ status: "off" });
    expect(store.started).toEqual([]);
    expect(gateway.messages).toBe(0);
    expect(zinc.calls).toEqual([]);
    expect(event("ideas.run")).toMatchObject({ outcome: "off", run_id: null });
  });

  it("not paid spends nothing", async () => {
    store.paid = false;
    world([2000], { zinc, gateway });
    expect(await runIdeas(req(), deps())).toEqual({ status: "refused", reason: "not_paid" });
    expect(store.started).toEqual([]);
    expect(gateway.messages).toBe(0);
    expect(zinc.calls).toEqual([]);
  });

  it("no facts spends nothing and starts no run", async () => {
    store.in = inputs({ facts: [] });
    world([2000], { zinc, gateway });
    expect(await runIdeas(req(), deps())).toEqual({ status: "no_facts" });
    expect(store.started).toEqual([]);
    expect(gateway.messages).toBe(0);
    expect(zinc.calls).toEqual([]);
  });

  it("a person who isn't live is refused as not found, with no run", async () => {
    store.in = null;
    expect(await runIdeas(req(), deps())).toEqual({ status: "refused", reason: "not_found" });
    expect(store.started).toEqual([]);
    expect(gateway.messages).toBe(0);
  });

  it("done, busy and limit refusals spend nothing", async () => {
    world([2000], { zinc, gateway });
    for (const reason of ["done", "busy", "limit"] as const) {
      store.refusal = reason;
      expect(await runIdeas(req({ roundId: "round-1" }), deps())).toEqual({ status: "refused", reason });
    }
    expect(gateway.messages).toBe(0);
    expect(zinc.calls).toEqual([]);
    expect(store.finished).toEqual([]);
  });

  it.each([
    ["ondemand_limit", "user", undefined],
    ["ondemand_total_limit", "total", true],
  ] as const)("AC-15: an on-demand run refused %s spends nothing and is logged; only the total alerts", async (reason, limit, alert) => {
    world([2000], { zinc, gateway });
    store.refusal = reason;
    expect(await runIdeas(req(), deps())).toEqual({ status: "refused", reason });
    expect(gateway.messages).toBe(0);
    expect(zinc.calls).toEqual([]);
    const e = event("ideas.ondemand_limit_reached");
    expect(e).toMatchObject({ user_id: req().userId, person_id: req().personId, limit });
    expect(e?.alert).toBe(alert);
  });
});

describe("runIdeas: started", () => {
  it("says once its run row exists, before anything is spent, so the caller can return while it goes on", async () => {
    world([2000, 2000, 2000], { zinc, gateway });
    const seen: { runId: string; messages: number; lookups: number }[] = [];
    const outcome = await runIdeas(req(), { ...deps(), started: (runId) => seen.push({ runId, messages: gateway.messages, lookups: zinc.calls.length }) });
    expect(outcome.status).toBe("saved");
    expect(seen).toEqual([{ runId: "run-1", messages: 0, lookups: 0 }]);
  });

  it("never says so for a run that was refused or never started", async () => {
    const seen: string[] = [];
    const started = (runId: string) => seen.push(runId);
    store.refusal = "busy";
    expect(await runIdeas(req(), { ...deps(), started })).toEqual({ status: "refused", reason: "busy" });
    store.refusal = null;
    store.in = inputs({ facts: [] });
    expect(await runIdeas(req(), { ...deps(), started })).toEqual({ status: "no_facts" });
    expect(seen).toEqual([]);
  });
});

describe("ideaRefusal", () => {
  it("passes every refusal start_idea_run gives", () => {
    for (const word of ["not_found", "not_paid", "done", "busy", "limit", "daily_limit", "closed", "ondemand_limit", "ondemand_total_limit"]) {
      expect(ideaRefusal(word)).toBe(word);
    }
  });

  it("fails safe on a word this code doesn't know: the run ends as a generic failure", () => {
    expect(() => ideaRefusal("something_new")).toThrow();
  });
});

describe("runIdeas: results", () => {
  it("saves up to keepMax within plus one over, from live offers only", async () => {
    // c1–c6 within $30 (2660 delivered), c7 and c8 over (3200, 3308), c9 only used.
    world([2000, 2000, 2000, 2000, 2000, 2000, 2500, 2600, 1000], { zinc, gateway });
    zinc.offers.set("P9", [rawOffer({ price: 1000, condition: "Used - Good" })]);
    // Nine asked for, so c9 is looked up too.
    store.s = settings({ candidates: 9 });

    const outcome = await runIdeas(req(), deps());

    expect(outcome).toEqual({ status: "saved", count: 6 });
    expect(store.saved.map((i) => i.retailerProductId)).toEqual(["P1", "P2", "P3", "P4", "P5", "P7"]);
    expect(store.saved.map((i) => i.rank)).toEqual([1, 2, 3, 4, 5, 6]);
    expect(store.saved[0]).toEqual({
      title: "Acme thing 1",
      retailer: "amazon",
      productUrl: "https://www.amazon.com/dp/P1",
      retailerProductId: "P1",
      offerId: "offer-1",
      sellerName: "Amazon",
      firstParty: true,
      priceCents: 2000,
      estShippingCents: 500,
      estTaxCents: 160,
      estTotalCents: 2660,
      handlingDaysMax: 1,
      deliveryDaysMin: 2,
      deliveryDaysMax: 4,
      arriveBy: "2026-11-22",
      reason: "Reason for c1",
      overBudget: false,
      rank: 1,
      imageUrl: "https://img.test/P1.jpg",
      source: "generated",
      listItemId: null,
    });
    expect(store.saved[5]).toMatchObject({ overBudget: true, estTotalCents: 3200 });
    expect(store.progressed.map((p) => p.stage)).toEqual(["brainstormed", "resolved", "ranked"]);
    expect(store.finished).toEqual([{ outcome: "saved", cost: expect.any(Number) }]);
    expect(event("ideas.run")).toMatchObject({
      run_id: "run-1",
      user_id: "user-1",
      person_id: "person-1",
      round_id: null,
      candidates: 9,
      resolved: 8,
      kept: 6,
      short: false,
      outcome: "saved",
    });
    expect(event("ideas.candidate_dropped")).toMatchObject({ reason: "unavailable" });
  });

  it("the budget falls back to the base budget, then the default", async () => {
    world([2000], { zinc, gateway });
    store.in = inputs({
      occasions: [{ rule: { kind: "birthday", month: 12, day: 20 }, ownBudgetCents: null }],
      baseBudgetCents: 4000,
      defaultBudgetCents: 2500,
    });
    await runIdeas(req(), deps());
    expect(gateway.bodies[0].content).toContain("Budget: $40.00");

    gateway.bodies = [];
    store.in = inputs({ occasions: [], baseBudgetCents: null, defaultBudgetCents: 2500 });
    await runIdeas(req(), deps());
    expect(gateway.bodies[0].content).toContain("Budget: $25.00");
    // 2660 delivered is over a $25 budget.
    expect(store.saved[0]).toMatchObject({ overBudget: true, arriveBy: null });
  });

  it("the budget counts the GiftsAF fee: judged on the whole charge, the total kept is the goods", async () => {
    const cardFees = { marginCents: 100, zincFeeCents: 100, cardFeeBps: 290, cardFeeFixedCents: 30 };
    const budget = (cents: number) => inputs({ occasions: [{ rule: { kind: "birthday", month: 12, day: 20 }, ownBudgetCents: cents }], cardFees });
    // Goods 2660 (no Zinc order fee in the total, planning 72), charged 2977 with the fee.
    world([2000], { zinc, gateway });
    store.in = budget(3000);
    await runIdeas(req(), deps());
    expect(store.saved[0]).toMatchObject({ overBudget: false, estTotalCents: 2660 });

    // The goods fit $28.00; the charge doesn't.
    store.saved = [];
    store.in = budget(2800);
    await runIdeas(req(), deps());
    expect(store.saved[0]).toMatchObject({ overBudget: true, estTotalCents: 2660 });

    // 15% over $24.00 allows 2760: the goods would fit it, the charge is dropped.
    store.saved = [];
    store.in = budget(2400);
    expect(await runIdeas(req(), deps())).toMatchObject({ status: "none" });
    expect(store.saved).toEqual([]);
  });

  it("a round run uses the round's budget, and its deadline as the order date", async () => {
    world([2000, 2000], { zinc, gateway });
    // Deadline Dec 18, occasion Dec 20: 1 + 4 days from the 18th arrives after the buffer.
    zinc.offers.set("P2", [rawOffer({ handling_days: { max: 0 }, shipping_options: [{ price: 500, delivery_days: { min: 0, max: 0 } }] })]);
    store.in = inputs({
      round: { occasion: "birthday", occasionDate: "2026-12-20", shipByDeadline: "2026-12-18", budgetCents: 5000, maxTotalCents: null },
    });
    const outcome = await runIdeas(req({ roundId: "round-1" }), deps());
    expect(outcome).toEqual({ status: "saved", count: 1 });
    expect(store.saved[0]).toMatchObject({ retailerProductId: "P2", arriveBy: "2026-12-18", overBudget: false });
    expect(gateway.bodies[0].content).toContain("Budget: $50.00");
    expect(event("ideas.candidate_dropped")).toMatchObject({ reason: "late" });
  });

  it("the prompts carry the account's over-budget allowance and the keep settings", async () => {
    world([2000, 2000], { zinc, gateway });
    store.in = inputs({ overBudgetPct: 25 });
    store.s = settings({ keepMin: 2, keepMax: 4 });
    await runIdeas(req(), deps());
    expect(gateway.bodies[0].system).toContain("up to 25% over");
    expect(gateway.bodies[1].system).toContain("keep the top 2 to 4.");
  });

  it("two searches that find the same product save it once", async () => {
    world([2000, 2000, 2000], { zinc, gateway });
    zinc.search.set("Acme thing 2", [{ product_id: "P1", title: "Acme thing 1", price: 2000 }]);
    expect(await runIdeas(req(), deps())).toEqual({ status: "saved", count: 2 });
    expect(store.saved.map((i) => i.retailerProductId)).toEqual(["P1", "P3"]);
    expect(event("ideas.candidate_dropped")).toMatchObject({ reason: "duplicate" });
    expect(event("ideas.run")).toMatchObject({ resolved: 2 });
  });

  it("a run whose round ended before it could save ends as none, with what it spent", async () => {
    world([2000, 2000], { zinc, gateway });
    store.ended = true;
    expect(await runIdeas(req(), deps())).toEqual({ status: "none" });
    expect(store.saved).toEqual([]);
    expect(store.finished).toEqual([{ outcome: "none", cost: expect.any(Number) }]);
    expect(store.finished[0].cost).toBeGreaterThan(0);
  });

  it("a run with nothing left saves nothing and returns none", async () => {
    world([9000, 9000], { zinc, gateway });
    expect(await runIdeas(req(), deps())).toEqual({ status: "none" });
    expect(store.saved).toEqual([]);
    expect(store.finished).toEqual([{ outcome: "none", cost: expect.any(Number) }]);
    expect(gateway.messages).toBe(1);
  });
});

describe("runIdeas: vendor trouble", () => {
  it("a 429 on one candidate drops only that one", async () => {
    world([2000, 2000, 2000], { zinc, gateway });
    zinc.search.set("Acme thing 2", 429);
    expect(await runIdeas(req(), deps())).toEqual({ status: "saved", count: 2 });
    expect(store.saved.map((i) => i.retailerProductId)).toEqual(["P1", "P3"]);
    expect(event("ideas.candidate_dropped")).toMatchObject({ reason: "vendor_error", kind: "unavailable" });
  });

  it("all candidates unavailable ends failed, not none", async () => {
    world([2000, 2000], { zinc, gateway });
    zinc.search.set("Acme thing 1", 503);
    zinc.search.set("Acme thing 2", 503);
    expect(await runIdeas(req(), deps())).toEqual({ status: "failed" });
    expect(store.finished).toEqual([{ outcome: "failed", cost: expect.any(Number) }]);
    expect(event("ideas.zinc_unauthorized")).toBeUndefined();
    expect(event("ideas.run")).toMatchObject({ error: "ZincError", error_kind: "unavailable", error_status: 503 });
  });

  it("AC-14: with nothing kept, one brainstorm lookup that errored ends failed, not none", async () => {
    world([9000, 9000], { zinc, gateway });
    zinc.search.set("Acme thing 2", 503);
    expect(await runIdeas(req(), deps())).toEqual({ status: "failed" });
    expect(store.finished).toEqual([{ outcome: "failed", cost: expect.any(Number) }]);
    expect(event("ideas.run")).toMatchObject({ outcome: "failed", error: "ZincError", error_kind: "unavailable", error_status: 503 });
  });

  it("AC-14: with nothing kept after the filter, a lookup that errored ends failed", async () => {
    world([2000, 2000], { zinc, gateway });
    zinc.search.set("Acme thing 2", 503);
    gateway.reasons.c1 = "Helps with their pregnancy";
    expect(await runIdeas(req(), deps())).toEqual({ status: "failed" });
  });

  it("AC-14: with nothing kept, a list lookup that errored ends failed, with or without a brainstorm", async () => {
    for (const facts of [[], inputs().facts]) {
      store = new FakeStore();
      store.in = inputs({ facts, round: ROUND, listGifts: [gift(1)] });
      zinc.offers.set(asinOf(1), 503);
      world([9000], { zinc, gateway });
      expect(await runIdeas(req({ roundId: "round-1" }), deps())).toEqual({ status: "failed" });
      expect(store.finished.map((f) => f.outcome)).toEqual(["failed"]);
    }
  });

  it("a round that ended during the run ends none, not failed, whatever its lookups did", async () => {
    world([2000, 2000], { zinc, gateway });
    zinc.search.set("Acme thing 2", 503);
    vi.spyOn(store, "save").mockResolvedValue(-1);
    expect(await runIdeas(req({ roundId: "round-1" }), deps())).toEqual({ status: "none" });
    expect(store.finished).toEqual([{ outcome: "none", cost: expect.any(Number) }]);
  });

  it("AC-14: a lookup that errored doesn't fail a run that kept something", async () => {
    store.in = inputs({ facts: [], round: ROUND, listGifts: listWorld(2, zinc) });
    zinc.offers.set(asinOf(1), 503);
    expect(await runIdeas(req({ roundId: "round-1" }), deps())).toEqual({ status: "saved", count: 1 });
  });

  it("an unauthorized key ends failed and logs the alert", async () => {
    world([2000, 2000], { zinc, gateway });
    zinc.search.set("Acme thing 1", 401);
    zinc.search.set("Acme thing 2", 401);
    expect(await runIdeas(req(), deps())).toEqual({ status: "failed" });
    expect(event("ideas.zinc_unauthorized")).toMatchObject({ alert: true, run_id: "run-1" });
    expect(event("ideas.run")).toMatchObject({ error: "ZincError", error_kind: "unauthorized", error_status: 401 });
  });

  it("one unauthorized lookup logs the alert, once, whatever the run came to", async () => {
    world([2000, 2000], { zinc, gateway });
    zinc.search.set("Acme thing 2", 401);
    expect(await runIdeas(req(), deps())).toEqual({ status: "saved", count: 1 });
    expect(events().filter((e) => e.event === "ideas.zinc_unauthorized")).toEqual([expect.objectContaining({ alert: true, run_id: "run-1" })]);
  });

  it("an unauthorized list lookup, or photo lookup, logs it too", async () => {
    store.in = inputs({ facts: [], round: ROUND, listGifts: [gift(1)] });
    zinc.offers.set(asinOf(1), 401);
    await runIdeas(req({ roundId: "round-1" }), deps());
    expect(event("ideas.zinc_unauthorized")).toMatchObject({ alert: true });
    log.mockClear();
    store.in = inputs({ facts: [], round: ROUND, listGifts: listWorld(1, zinc) });
    zinc.details.set(asinOf(1), 403);
    expect(await runIdeas(req({ roundId: "round-1" }), deps())).toEqual({ status: "saved", count: 1 });
    expect(event("ideas.zinc_unauthorized")).toMatchObject({ alert: true });
  });

  it("an abort while resolving ends deadline, not none", async () => {
    world([2000, 2000], { zinc, gateway });
    const controller = new AbortController();
    zinc.onCall = () => {
      controller.abort();
      throw new DOMException("aborted", "AbortError");
    };
    expect(await runIdeas(req({ signal: controller.signal }), deps())).toEqual({ status: "deadline" });
    expect(store.finished).toEqual([{ outcome: "deadline", cost: expect.any(Number) }]);
    expect(gateway.messages).toBe(1);
  });

  it("an unreadable AI reply ends failed and still counts its cost", async () => {
    gateway.fetch = (async (url: string) => {
      if (url.endsWith("/v1/models")) {
        return json({ data: [{ id: AI_MODELS.ideas, pricing: { input: "0.00001", output: "0.0001", web_search: "10" } }] });
      }
      return json({ content: [{ type: "text", text: "not json" }], usage: { input_tokens: 0, output_tokens: 2000 } });
    }) as typeof fetch;
    expect(await runIdeas(req(), deps())).toEqual({ status: "failed" });
    expect(store.finished).toEqual([{ outcome: "failed", cost: 20 }]);
  });

  it("a non-Zinc failure in one lookup starts no more lookups, and counts every one that started", async () => {
    world([2000, 2000, 2000], { zinc, gateway });
    store.s = settings({ zincRequestsPerSecond: 1 });
    // Every Zinc reply takes a moment, so slower candidates are still going when one fails.
    zinc.onCall = () => new Promise((r) => setTimeout(r, 1));
    let sleeps = 0;
    const d = deps();
    d.sleep = async (ms) => {
      // The second candidate's wait fails with an error that isn't Zinc's.
      if (++sleeps === 1) throw new TypeError("boom");
      t += ms;
    };
    let callsAtFinish = -1;
    const finish = store.finish.bind(store);
    store.finish = async (runId, outcome, cost) => {
      callsAtFinish = zinc.calls.length;
      return finish(runId, outcome, cost);
    };
    expect(await runIdeas(req(), d)).toEqual({ status: "failed" });
    await new Promise((r) => setTimeout(r, 50));
    expect(zinc.calls.length).toBe(callsAtFinish);
    expect(store.finished).toEqual([{ outcome: "failed", cost: 14 + zinc.calls.length }]);
  });

  it("an AI call cut off by its timeout marks the run's cost unknown", async () => {
    world([2000], { zinc, gateway });
    store.s = settings({ aiTimeoutMs: 5 });
    const prices = gateway.fetch;
    gateway.fetch = (async (url: string, init?: RequestInit) => {
      if (url.endsWith("/v1/models")) return prices(url, init);
      // The brainstorm never answers: the timeout cuts it off, so what it used is never known.
      return new Promise((_res, rej) => init?.signal?.addEventListener("abort", () => rej(init.signal!.reason)));
    }) as typeof fetch;
    expect(await runIdeas(req(), deps())).toEqual({ status: "failed" });
    expect(store.finished).toEqual([{ outcome: "failed", cost: 0 }]);
    expect(event("ideas.run")).toMatchObject({ outcome: "failed", costUnknown: true });
  });

  it("a run whose AI calls all answered doesn't say its cost is unknown", async () => {
    world([2000], { zinc, gateway });
    await runIdeas(req(), deps());
    expect(event("ideas.run")).not.toHaveProperty("costUnknown");
  });

  it("a pricing failure is a counted, failed run that spends nothing", async () => {
    gateway.fetch = (async () => json({}, 500)) as typeof fetch;
    expect(await runIdeas(req(), deps())).toEqual({ status: "failed" });
    expect(store.started).toHaveLength(1);
    expect(store.finished).toEqual([{ outcome: "failed", cost: 0 }]);
    expect(zinc.calls).toEqual([]);
    expect(event("ideas.run")).toMatchObject({ run_id: "run-1", outcome: "failed", stage: "started" });
  });
});

describe("runIdeas: out of AI credit", () => {
  it("a 402 on the brainstorm ends the run as no_credit", async () => {
    world([2000, 2000], { zinc, gateway });
    gateway.outOfCredit = "brainstorm";
    expect(await runIdeas(req(), deps())).toEqual({ status: "no_credit" });
    expect(store.started).toHaveLength(1);
    expect(store.finished).toEqual([{ outcome: "no_credit", cost: 0 }]);
    expect(zinc.calls).toEqual([]);
  });

  it("a 402 on the ranking call after a paid brainstorm ends as failed and counts", async () => {
    world([2000, 2000], { zinc, gateway });
    gateway.outOfCredit = "rank";
    expect(await runIdeas(req(), deps())).toEqual({ status: "failed" });
    // 14¢ of brainstorm and 4¢ of lookups were paid for.
    expect(store.finished).toEqual([{ outcome: "failed", cost: 18 }]);
    expect(event("ideas.run")).toMatchObject({ outcome: "failed", error_kind: "no_credit", error_status: 402 });
  });

  it("with list gifts kept, a 402 still saves them", async () => {
    world([2000, 2000], { zinc, gateway });
    gateway.outOfCredit = "brainstorm";
    store.in = inputs({ round: ROUND, listGifts: listWorld(1, zinc) });
    expect(await runIdeas(roundReq(), deps())).toEqual({ status: "saved", count: 1 });
    expect(store.saved.map((i) => i.listItemId)).toEqual(["item-1"]);
    expect(store.finished).toEqual([{ outcome: "saved", cost: expect.any(Number) }]);
  });

  it("a list pass that spent Zinc lookups and kept nothing, then a 402, still ends no_credit", async () => {
    // The trade-off: an uncounted run can spend Zinc cents; idea_round_runs_per_day still counts it.
    world([2000], { zinc, gateway });
    gateway.outOfCredit = "brainstorm";
    store.in = inputs({ round: ROUND, listGifts: listWorld(1, zinc, 9000) });
    expect(await runIdeas(roundReq(), deps())).toEqual({ status: "no_credit" });
    expect(zinc.count("offers")).toBe(1);
    expect(store.finished).toEqual([{ outcome: "no_credit", cost: 1 }]);
    expect(event("ideas.run")).toMatchObject({ outcome: "no_credit", cost_cents: 1 });
  });

  it("ideas.run logs outcome no_credit, ids only", async () => {
    world([2000, 2000], { zinc, gateway });
    gateway.outOfCredit = "brainstorm";
    await runIdeas(req(), deps());
    expect(event("ideas.run")).toMatchObject({
      run_id: "run-1",
      user_id: "user-1",
      person_id: "person-1",
      outcome: "no_credit",
      error: "AiError",
      error_kind: "no_credit",
      cost_cents: 0,
    });
    const all = lines().join("\n");
    for (const text of ["team-secret", "insufficient_funds", "fishing", "Bob"]) expect(all).not.toContain(text);
  });
});

describe("runIdeas: cost and speed", () => {
  it("stops at the cost cap and saves nothing", async () => {
    world([2000, 2000, 2000], { zinc, gateway });
    // 95.5¢ of output plus 3¢ of searches: room for one 1¢ lookup under the 100¢ cap.
    gateway.brainstormUsage = { input_tokens: 0, output_tokens: 9550, server_tool_use: { web_search_requests: 3 } };
    expect(await runIdeas(req(), deps())).toEqual({ status: "cost_cap" });
    expect(zinc.calls).toHaveLength(1);
    expect(store.saved).toEqual([]);
    expect(gateway.messages).toBe(1);
    expect(store.finished).toEqual([{ outcome: "cost_cap", cost: 100 }]);
    expect(event("ideas.run")).toMatchObject({ outcome: "cost_cap", cost_cents: 100 });
  });

  it("doesn't rank when the rank could pass the cap", async () => {
    world([2000, 2000, 2000], { zinc, gateway });
    // 14¢ brainstorm + 6¢ of lookups; a 6000-token rank reply alone is 60¢.
    store.s = settings({ runMaxCents: 70 });
    expect(await runIdeas(req(), deps())).toEqual({ status: "cost_cap" });
    expect(zinc.calls).toHaveLength(6);
    expect(gateway.messages).toBe(1);
    expect(store.saved).toEqual([]);
  });

  it("starts no more than zinc_requests_per_second calls a second", async () => {
    world([2000, 2000, 2000, 2000], { zinc, gateway });
    store.s = settings({ zincRequestsPerSecond: 2 });
    await runIdeas(req(), deps());
    const at = zinc.calls.map((c) => c.at);
    expect(at).toHaveLength(8);
    for (let i = 2; i < at.length; i++) expect(at[i] - at[i - 2]).toBeGreaterThanOrEqual(1000);
  });

  it("with a share of 5 at 10 a second, lookups start 500 ms apart (ALL-125)", async () => {
    world([2000, 2000, 2000], { zinc, gateway });
    store.s = settings({ zincRequestsPerSecond: 10 });
    const start = t;
    await runIdeas(req(), { ...deps(), zincShare: 5 });
    const at = zinc.calls.slice(0, 5).map((c) => c.at - start);
    expect(at).toEqual([0, 500, 1000, 1500, 2000]);
  });

  it("with a share of 5 at 3 a second (0.6), lookups start at least 1667 ms apart (ALL-125)", async () => {
    world([2000, 2000, 2000], { zinc, gateway });
    store.s = settings({ zincRequestsPerSecond: 3 });
    const start = t;
    await runIdeas(req(), { ...deps(), zincShare: 5 });
    const at = zinc.calls.slice(0, 3).map((c) => c.at - start);
    expect(at[0]).toBe(0);
    expect(at[1]).toBeGreaterThanOrEqual(1667);
    expect(at[2]).toBeGreaterThanOrEqual(3333);
  });

  it("with no share, lookups keep today's spacing at 10 a second (ALL-125)", async () => {
    world([2000, 2000, 2000], { zinc, gateway });
    store.s = settings({ zincRequestsPerSecond: 10 });
    const start = t;
    await runIdeas(req(), deps());
    const at = zinc.calls.slice(0, 3).map((c) => c.at - start);
    expect(at).toEqual([0, 100, 200]);
  });

  it("resolves candidates in parallel", async () => {
    world([2000, 2000, 2000], { zinc, gateway });
    let searches = 0;
    let offersSawAllSearches = true;
    zinc.onCall = async (kind) => {
      if (kind === "search") searches++;
      else if (searches < 3) offersSawAllSearches = false;
      // Let other candidates run before this call answers.
      await new Promise((r) => setTimeout(r, 0));
    };
    await runIdeas(req(), deps());
    expect(zinc.calls.slice(0, 3).map((c) => c.kind)).toEqual(["search", "search", "search"]);
    expect(offersSawAllSearches).toBe(true);
  });
});

describe("runIdeas: privacy and safety", () => {
  it("facts and avoid titles reach the AI with names replaced", async () => {
    world([2000, 2000], { zinc, gateway });
    store.in = inputs({ avoidTitles: ["Smith family tackle box for Bob"], facts: [fact("Bob loves fishing with Jim")] });
    await runIdeas(req(), deps());
    expect(gateway.bodies).toHaveLength(2);
    for (const b of gateway.bodies) {
      expect(b.content).not.toMatch(/Bob|Smith|Jim/);
      expect(b.content).toContain("them loves fishing with them");
    }
    expect(gateway.bodies[0].content).toContain("them family tackle box for them");
  });

  it("facts and avoid titles reach the AI with emails, phones and addresses removed (ALL-134)", async () => {
    world([2000, 2000], { zinc, gateway });
    store.in = inputs({
      avoidTitles: ["Mug engraved 12 Elm St"],
      facts: [fact("loves letters, write to 12 Elm St"), fact("texts from 555-123-4567 or bob@example.com"), fact("shoe size 10.5")],
    });
    await runIdeas(req(), deps());
    expect(gateway.bodies).toHaveLength(2);
    for (const b of gateway.bodies) {
      expect(b.content).not.toMatch(/Elm St|555-123-4567|example\.com/);
      expect(b.content).toContain("loves letters, write to [contact removed]");
      expect(b.content).toContain("shoe size 10.5");
    }
    expect(gateway.bodies[0].content).toContain("Mug engraved [contact removed]");
    // Only what's sent is filtered: the store's facts are untouched.
    expect(store.in!.facts[0].value).toBe("loves letters, write to 12 Elm St");
  });

  it("an address on a street named like the person is still stripped: contacts go before names (ALL-134)", async () => {
    world([2000, 2000], { zinc, gateway });
    store.in = inputs({ names: ["Harris"], facts: [fact("write to 12 Harris Rd")] });
    await runIdeas(req(), deps());
    for (const b of gateway.bodies) {
      expect(b.content).toContain("write to [contact removed]");
      expect(b.content).not.toContain("12 them");
    }
  });

  it("ideas.run carries no contact text (E6, ALL-134)", async () => {
    world([2000, 2000], { zinc, gateway });
    store.in = inputs({ facts: [fact("write to 12 Elm St, bob@example.com, 555-123-4567")] });
    await runIdeas(req(), deps());
    const all = lines().join("\n");
    for (const text of ["Elm", "example.com", "4567", "contact removed"]) expect(all).not.toContain(text);
  });

  it("a search naming the person never reaches Zinc", async () => {
    world([2000, 2000], { zinc, gateway });
    gateway.ideas[1].search = "fishing rod for bob";
    await runIdeas(req(), deps());
    expect(zinc.calls.map((c) => c.target)).toEqual(["Acme thing 1", "P1"]);
    expect(event("ideas.candidate_dropped")).toMatchObject({ reason: "names" });
  });

  it("a sensitive title or reason is dropped", async () => {
    world([2000, 2000, 2000], { zinc, gateway });
    gateway.reasons.c1 = "Helps with his diabetes";
    zinc.search.set("Acme thing 3", [{ product_id: "P3", title: "Prayer journal", price: 2000 }]);
    gateway.ideas[2].brand = null;
    expect(await runIdeas(req(), deps())).toEqual({ status: "saved", count: 1 });
    expect(store.saved.map((i) => i.retailerProductId)).toEqual(["P2"]);
    expect(events().filter((e) => e.event === "ideas.candidate_dropped" && e.reason === "sensitive")).toHaveLength(2);
  });

  it("ideas.run carries no fact, title or reason text", async () => {
    world([2000, 2000], { zinc, gateway });
    store.in = inputs({ facts: [fact("Bob loves fishing")], avoidTitles: ["Old tackle box"] });
    await runIdeas(req(), deps());
    const all = lines().join("\n");
    for (const text of ["fishing", "Bob", "Smith", "Jim", "Acme", "Idea 1", "Reason for", "tackle", "thing"]) {
      expect(all).not.toContain(text);
    }
    expect(event("ideas.run_started")).toMatchObject({ run_id: "run-1" });
    expect(event("ideas.run")).toMatchObject({ kept: 2, short: true, stage: "ranked", ms: expect.any(Number) });
  });
});

// ─── list gifts first, photos, and the price ceiling (ALL-29 Task 6) ─────────

const ROUND = { occasion: "birthday" as const, occasionDate: "2026-12-20", shipByDeadline: "2026-12-10", budgetCents: 5000, maxTotalCents: null };

/** List gift i's ASIN. */
const asinOf = (i: number) => `B0L${String(i).padStart(7, "0")}`;
/** List gift i: an Amazon link priced at the list's $20, unless overridden. */
const gift = (i: number, o: Partial<ListGift> = {}): ListGift => ({
  itemId: `item-${i}`,
  name: `List gift ${i}`,
  url: `https://www.amazon.com/dp/${asinOf(i)}`,
  asin: asinOf(i),
  listPriceCents: 2000,
  imageUrl: null,
  ...o,
});

/** n Amazon list gifts with live offers, each with a photo on its details page. */
function listWorld(n: number, z: FakeZinc, price = 2000): ListGift[] {
  return Array.from({ length: n }, (_, k) => {
    const i = k + 1;
    z.offers.set(asinOf(i), [rawOffer({ offer_id: `loff-${i}`, price })]);
    z.details.set(asinOf(i), { status: "completed", product_id: asinOf(i), main_image: `https://img.test/${asinOf(i)}.jpg` });
    return gift(i);
  });
}

const roundReq = () => req({ roundId: "round-1" });

describe("runIdeas: list gifts first", () => {
  it("three qualifying list gifts are saved first and no brainstorm runs", async () => {
    world([2000, 2000], { zinc, gateway });
    store.in = inputs({ round: ROUND, listGifts: listWorld(3, zinc) });

    expect(await runIdeas(roundReq(), deps())).toEqual({ status: "saved", count: 3 });

    expect(gateway.messages).toBe(0);
    expect(zinc.count("search")).toBe(0);
    expect(store.saved.map((i) => [i.listItemId, i.rank, i.source])).toEqual([
      ["item-1", 1, "list"],
      ["item-2", 2, "list"],
      ["item-3", 3, "list"],
    ]);
    expect(store.saved[0]).toEqual({
      title: "List gift 1",
      retailer: "Amazon",
      productUrl: `https://www.amazon.com/dp/${asinOf(1)}`,
      retailerProductId: asinOf(1),
      offerId: "loff-1",
      sellerName: "Amazon",
      firstParty: true,
      priceCents: 2000,
      estShippingCents: 500,
      estTaxCents: 160,
      estTotalCents: 2660,
      handlingDaysMax: 1,
      deliveryDaysMin: 2,
      deliveryDaysMax: 4,
      arriveBy: "2026-12-15",
      reason: "On their list",
      overBudget: false,
      rank: 1,
      imageUrl: `https://img.test/${asinOf(1)}.jpg`,
      source: "list",
      listItemId: "item-1",
    });
    // Three offers lookups and three photo calls.
    expect(store.finished).toEqual([{ outcome: "saved", cost: 6 }]);
    const listEvents = events().filter((e) => e.event === "ideas.list_gift");
    expect(listEvents).toHaveLength(3);
    expect(listEvents[0]).toEqual(expect.objectContaining({ run_id: "run-1", route: "amazon", outcome: "kept" }));
    // Ids, routes and outcomes only: no title, link or photo (E6, T42).
    const all = lines().join("\n");
    for (const text of ["List gift", "amazon.com", "img.test"]) expect(all).not.toContain(text);
  });

  it("two qualifying list gifts are kept and the brainstorm fills up to idea_keep_max", async () => {
    world([2000, 2000, 2000, 2000, 2000], { zinc, gateway });
    store.in = inputs({ round: ROUND, listGifts: listWorld(2, zinc) });

    expect(await runIdeas(roundReq(), deps())).toEqual({ status: "saved", count: 5 });

    expect(gateway.messages).toBe(2);
    expect(store.saved.map((i) => [i.source, i.rank])).toEqual([
      ["list", 1],
      ["list", 2],
      ["generated", 3],
      ["generated", 4],
      ["generated", 5],
    ]);
    expect(store.saved.slice(2).map((i) => i.retailerProductId)).toEqual(["P1", "P2", "P3"]);
    expect(store.saved[2]).toMatchObject({ listItemId: null, imageUrl: "https://img.test/P1.jpg" });
  });

  it.each([
    { why: "names another product than its saved ASIN", url: "https://www.amazon.com/dp/B0OTHERONE", outcome: "link_mismatch" },
    { why: "is another marketplace's", url: `https://www.amazon.co.uk/dp/${asinOf(1)}`, outcome: "other_marketplace" },
    { why: "has no ASIN to compare with its saved one", url: "https://www.amazon.com/hz/wishlist/item", outcome: "link_mismatch" },
    { why: "has a Shopify-like path", url: "https://www.amazon.com/products/blue-mug", outcome: "link_mismatch" },
  ])("an Amazon list gift whose link $why is refused with no lookup, and the next gift is still offered", async (g) => {
    const [bad, good] = listWorld(2, zinc);
    store.in = inputs({ facts: [], round: ROUND, listGifts: [{ ...bad, url: g.url }, good] });
    expect(await runIdeas(roundReq(), deps())).toEqual({ status: "saved", count: 1 });
    expect(store.saved.map((i) => i.listItemId)).toEqual(["item-2"]);
    // One offers lookup and one photo, both for the good gift.
    expect(zinc.calls.map((c) => c.target)).toEqual([asinOf(2), asinOf(2)]);
    expect(store.finished).toEqual([{ outcome: "saved", cost: 2 }]);
    const refused = events().filter((e) => e.event === "ideas.list_gift" && e.outcome !== "kept");
    expect(refused).toEqual([{ event: "ideas.list_gift", at: expect.any(String), run_id: "run-1", route: "amazon", outcome: g.outcome }]);
  });

  it("an Amazon list gift with no saved ASIN, as the extension saves it, is offered at its list price through the store check", async () => {
    const [g] = listWorld(1, zinc);
    zinc.orderable.add(g.url);
    // The link's ASIN is excluded and has a live offer and photo: none of it is used.
    store.in = inputs({ facts: [], round: ROUND, excluded: [asinOf(1)], listGifts: [{ ...g, asin: null, listPriceCents: 1500 }] });
    expect(await runIdeas(roundReq(), deps())).toEqual({ status: "saved", count: 1 });
    expect(store.saved[0]).toMatchObject({ retailer: "Amazon", retailerProductId: null, offerId: null, priceCents: 1500, deliveryDaysMax: 7, imageUrl: null });
    expect(zinc.calls).toHaveLength(1);
    expect(store.finished).toEqual([{ outcome: "saved", cost: 1 }]);
  });

  it("an ASIN saved with another store's link is ignored: the gift is priced by its link", async () => {
    zinc.details.set("123", { status: "completed", product_id: "123", price: 2000 });
    store.in = inputs({ facts: [], round: ROUND, listGifts: [gift(1, { url: "https://www.etsy.com/listing/123/mug" })] });
    expect(await runIdeas(roundReq(), deps())).toEqual({ status: "saved", count: 1 });
    expect(zinc.calls.map((c) => c.target)).toEqual(["123"]);
    expect(store.saved[0]).toMatchObject({ retailer: "etsy.com", retailerProductId: "123" });
  });

  it("a person with no facts and one list gift gets that one idea", async () => {
    store.in = inputs({ facts: [], round: ROUND, listGifts: listWorld(1, zinc) });
    expect(await runIdeas(roundReq(), deps())).toEqual({ status: "saved", count: 1 });
    expect(gateway.messages).toBe(0);
    expect(store.saved).toEqual([expect.objectContaining({ source: "list", listItemId: "item-1", rank: 1 })]);
  });

  it("a 200-item list makes at most idea_list_lookups_max lookups and saves what qualified", async () => {
    const gifts = listWorld(200, zinc, 9000);
    // Only gifts 4 and 9 are within the allowance.
    zinc.offers.set(asinOf(4), [rawOffer({ price: 2000 })]);
    zinc.offers.set(asinOf(9), [rawOffer({ price: 2000 })]);
    store.in = inputs({ facts: [], round: ROUND, listGifts: gifts });

    expect(await runIdeas(roundReq(), deps())).toEqual({ status: "saved", count: 2 });

    expect(zinc.count("offers")).toBe(10);
    expect(zinc.calls.filter((c) => c.kind === "offers").map((c) => c.target)).toEqual(
      Array.from({ length: 10 }, (_, k) => asinOf(k + 1)),
    );
    expect(store.saved.map((i) => i.listItemId)).toEqual(["item-4", "item-9"]);
  });

  it("stops looking once idea_keep_max list gifts qualify", async () => {
    store.s = settings({ keepMax: 2, zincRequestsPerSecond: 1 });
    store.in = inputs({ facts: [], round: ROUND, listGifts: listWorld(6, zinc) });
    // The rate limit's wait takes real time, so earlier replies are in before the next lookup's turn.
    const d = deps();
    d.sleep = async (ms) => {
      await new Promise((r) => setTimeout(r, 5));
      t += ms;
    };
    expect(await runIdeas(roundReq(), d)).toEqual({ status: "saved", count: 2 });
    expect(store.saved.map((i) => i.listItemId)).toEqual(["item-1", "item-2"]);
    expect(zinc.count("offers")).toBeLessThan(6);
  });

  it("list gifts that qualified are saved when the cost cap stops the brainstorm", async () => {
    world([2000, 2000, 2000], { zinc, gateway });
    store.in = inputs({ round: ROUND, listGifts: listWorld(2, zinc) });
    // 2¢ of list lookups, then 95.5¢ of output and 3¢ of searches: no room for any AI lookup.
    gateway.brainstormUsage = { input_tokens: 0, output_tokens: 9550, server_tool_use: { web_search_requests: 3 } };

    expect(await runIdeas(roundReq(), deps())).toEqual({ status: "saved", count: 2 });

    expect(store.saved.map((i) => i.listItemId)).toEqual(["item-1", "item-2"]);
    expect(store.finished).toEqual([{ outcome: "saved", cost: expect.any(Number) }]);
    expect(zinc.count("search")).toBe(0);
  });

  it("list gifts that qualified are saved when the deadline cuts the brainstorm off", async () => {
    store.in = inputs({ round: ROUND, listGifts: listWorld(1, zinc) });
    const controller = new AbortController();
    const prices = gateway.fetch;
    gateway.fetch = (async (url: string, init?: RequestInit) => {
      if (url.endsWith("/v1/models")) return prices(url, init);
      controller.abort();
      throw new DOMException("aborted", "AbortError");
    }) as typeof fetch;
    expect(await runIdeas(req({ roundId: "round-1", signal: controller.signal }), deps())).toEqual({ status: "saved", count: 1 });
    expect(store.finished).toEqual([{ outcome: "saved", cost: expect.any(Number) }]);
  });

  it("list gift titles never reach the brainstorm prompt", async () => {
    world([2000], { zinc, gateway });
    zinc.offers.set(asinOf(1), [rawOffer({ price: 2000 })]);
    store.in = inputs({ round: ROUND, listGifts: [gift(1, { name: "Grandma's secret lamp" })] });
    await runIdeas(roundReq(), deps());
    expect(gateway.bodies.length).toBeGreaterThan(0);
    for (const b of gateway.bodies) expect(`${b.system}\n${b.content}`).not.toMatch(/secret lamp/i);
  });

  it("a list gift that can't arrive in time, or is past the allowance, isn't saved", async () => {
    zinc.offers.set(asinOf(1), [rawOffer({ handling_days: { max: 9 } })]);
    zinc.offers.set(asinOf(2), [rawOffer({ price: 9000 })]);
    // A store Zinc can only check: the list's price, arriving in planning_delivery_days (7).
    const checked = gift(3, { url: "https://shop.example/blue-vase", asin: null, listPriceCents: 1500 });
    zinc.orderable.add(checked.url);
    store.in = inputs({ facts: [], round: ROUND, listGifts: [gift(1), gift(2), checked] });

    expect(await runIdeas(roundReq(), deps())).toEqual({ status: "saved", count: 1 });
    expect(store.saved[0]).toMatchObject({
      listItemId: "item-3",
      retailer: "shop.example",
      productUrl: "https://shop.example/blue-vase",
      retailerProductId: null,
      offerId: null,
      priceCents: 1500,
      estShippingCents: 0,
      estTotalCents: 1500 + 120,
      handlingDaysMax: 0,
      deliveryDaysMax: 7,
      arriveBy: "2026-12-17",
      imageUrl: null,
    });
    expect(events().filter((e) => e.event === "ideas.list_gift").map((e) => e.outcome)).toEqual(["late", "over_limit", "kept"]);

    // The same checked gift, with a deadline 7 days can't make (Dec 18 + 7 is past Dec 20 less the buffer).
    store.in = inputs({ facts: [], round: { ...ROUND, shipByDeadline: "2026-12-18" }, listGifts: [checked] });
    store.saved = [];
    expect(await runIdeas(roundReq(), deps())).toEqual({ status: "none" });
    expect(store.saved).toEqual([]);
  });

  it("a gift whose delivery Zinc doesn't know is judged on planning_delivery_days", async () => {
    // An Etsy listing: details with a price but no delivery days.
    const etsy = gift(1, { url: "https://www.etsy.com/listing/123/mug", asin: null });
    zinc.details.set("123", { status: "completed", product_id: "123", price: 2000, main_image: "https://img.test/e.jpg" });
    store.in = inputs({ facts: [], round: { ...ROUND, shipByDeadline: "2026-12-11" }, listGifts: [etsy] });
    expect(await runIdeas(roundReq(), deps())).toEqual({ status: "saved", count: 1 });
    expect(store.saved[0]).toMatchObject({
      retailer: "etsy.com",
      retailerProductId: "123",
      deliveryDaysMax: 7,
      arriveBy: "2026-12-18",
      imageUrl: "https://img.test/e.jpg",
    });
    // The photo came with the details: no second call.
    expect(zinc.calls).toHaveLength(1);

    store.in = inputs({ facts: [], round: { ...ROUND, shipByDeadline: "2026-12-14" }, listGifts: [etsy] });
    expect(await runIdeas(roundReq(), deps())).toEqual({ status: "none" });
  });

  it("list lookups count toward idea_run_max_cents", async () => {
    store.s = settings({ runMaxCents: 2 });
    store.in = inputs({ facts: [], round: ROUND, listGifts: listWorld(5, zinc) });
    expect(await runIdeas(roundReq(), deps())).toEqual({ status: "saved", count: 2 });
    expect(zinc.count("offers")).toBe(2);
    expect(zinc.count("details")).toBe(0);
    expect(store.finished).toEqual([{ outcome: "saved", cost: 2 }]);
  });

  it("a details lookup Zinc rejects, then the store check, is charged twice and counts twice toward idea_list_lookups_max", async () => {
    // Etsy listings with no details reply (404, rejected): each falls back to the store check.
    const etsy = (i: number) => gift(i, { url: `https://www.etsy.com/listing/${i}/mug`, asin: null, listPriceCents: 1500 });
    const gifts = [etsy(1), etsy(2)];
    for (const g of gifts) zinc.orderable.add(g.url);
    store.s = settings({ listLookupsMax: 3 });
    store.in = inputs({ facts: [], round: ROUND, listGifts: gifts });

    expect(await runIdeas(roundReq(), deps())).toEqual({ status: "saved", count: 1 });

    // Gift 1: details, then the check (2). Gift 2: details (3); its check would be the 4th.
    // The two gifts' lookups run side by side, so only the set is fixed.
    expect(zinc.calls.map((c) => `${c.kind} ${c.target}`).sort()).toEqual(["check https://www.etsy.com/listing/1/mug", "details 1", "details 2"]);
    expect(store.saved.map((i) => i.listItemId)).toEqual(["item-1"]);
    expect(store.finished).toEqual([{ outcome: "saved", cost: 3 }]);
  });

  it("a list gift already given or rejected as a product isn't offered", async () => {
    store.in = inputs({ facts: [], round: ROUND, listGifts: listWorld(2, zinc), excluded: [asinOf(1)] });
    expect(await runIdeas(roundReq(), deps())).toEqual({ status: "saved", count: 1 });
    expect(store.saved.map((i) => i.listItemId)).toEqual(["item-2"]);
  });

  it("a Walmart list gift already given isn't offered (excluded keyed by store)", async () => {
    zinc.offers.set("123", [rawOffer({ price: 1000 })]);
    zinc.offers.set("456", [rawOffer({ price: 1000 })]);
    store.in = inputs({
      facts: [],
      round: ROUND,
      excluded: ["walmart:123"],
      listGifts: [gift(1, { url: "https://www.walmart.com/ip/Blue-Mug/123" }), gift(2, { url: "https://www.walmart.com/ip/456" })],
    });
    expect(await runIdeas(roundReq(), deps())).toEqual({ status: "saved", count: 1 });
    expect(store.saved.map((i) => i.listItemId)).toEqual(["item-2"]);
  });

  it("an AI idea for a product already kept from the list is dropped as a duplicate", async () => {
    world([2000, 2000], { zinc, gateway });
    zinc.search.set("Acme thing 1", [{ product_id: asinOf(1), title: "Acme thing 1", price: 2000, image: "https://img.test/x.jpg" }]);
    store.in = inputs({ round: ROUND, listGifts: listWorld(1, zinc) });
    await runIdeas(roundReq(), deps());
    expect(store.saved.map((i) => i.retailerProductId)).toEqual([asinOf(1), "P2"]);
  });
});

describe("runIdeas: the list gift cap leaves room for AI ideas (T105)", () => {
  const capped = (o: Partial<IdeaSettings> = {}) => settings({ listKeepMax: 3, ...o });
  /** Offers lookups of list gifts (their ASINs), not the AI candidates'. */
  const listOffers = () => zinc.calls.filter((c) => c.kind === "offers" && c.target.startsWith("B0L")).length;
  /** Zinc's offers replies take real time, so every gift the pass would start has started before the first reply. */
  const slowOffers = (advanceMs = 0) => {
    zinc.onCall = async (kind) => {
      if (kind !== "offers") return;
      t += advanceMs;
      await new Promise((r) => setTimeout(r, 10));
    };
  };

  it("AC-1: with 9 qualifying list gifts and a cap of 3, the round has 3 list gifts first and 2 AI ideas", async () => {
    store.s = capped();
    world([2000, 2000, 2000, 2000, 2000], { zinc, gateway });
    store.in = inputs({ round: ROUND, listGifts: listWorld(9, zinc) });
    slowOffers();

    expect(await runIdeas(roundReq(), deps())).toEqual({ status: "saved", count: 5 });

    expect(listOffers()).toBe(3);
    expect(store.saved.map((i) => [i.source, i.listItemId, i.rank])).toEqual([
      ["list", "item-1", 1],
      ["list", "item-2", 2],
      ["list", "item-3", 3],
      ["generated", null, 4],
      ["generated", null, 5],
    ]);
    expect(event("ideas.run")).toMatchObject({ list_kept: 3, kept: 5 });
  });

  it("AC-2 (a guard: the AI ran here before too): with 2 qualifying list gifts and a cap of 3, the round has those 2 and 3 AI ideas", async () => {
    store.s = capped();
    world([2000, 2000, 2000, 2000, 2000], { zinc, gateway });
    store.in = inputs({ round: ROUND, listGifts: listWorld(2, zinc) });

    expect(await runIdeas(roundReq(), deps())).toEqual({ status: "saved", count: 5 });
    expect(store.saved.map((i) => i.source)).toEqual(["list", "list", "generated", "generated", "generated"]);
  });

  it("AC-3: the cap off looks list gifts up as before, all at the rate limit, not in batches", async () => {
    store.s = capped({ listKeepMax: 5 });
    store.in = inputs({ facts: [], round: ROUND, listGifts: listWorld(9, zinc) });
    slowOffers();

    expect(await runIdeas(roundReq(), deps())).toEqual({ status: "saved", count: 5 });
    expect(listOffers()).toBe(9);
  });

  it("AC-3: the cap at idea_keep_max is the off switch: 3 qualifying list gifts and no brainstorm, as before", async () => {
    store.s = capped({ listKeepMax: 5 });
    world([2000, 2000], { zinc, gateway });
    // Only the first three are within the allowance.
    store.in = inputs({ round: ROUND, listGifts: listWorld(9, zinc, 9000) });
    for (const i of [1, 2, 3]) zinc.offers.set(asinOf(i), [rawOffer({ price: 2000 })]);

    expect(await runIdeas(roundReq(), deps())).toEqual({ status: "saved", count: 3 });
    expect(gateway.messages).toBe(0);
    expect(store.saved.map((i) => i.listItemId)).toEqual(["item-1", "item-2", "item-3"]);
  });

  it("AC-4: no list lookups past the cap, and the lookup cost counts only the calls made", async () => {
    store.s = capped();
    store.in = inputs({ facts: [], round: ROUND, listGifts: listWorld(9, zinc) });
    slowOffers();

    expect(await runIdeas(roundReq(), deps())).toEqual({ status: "saved", count: 3 });

    // Three offers lookups and three photos: 6 cents, not 10 lookups and 3 photos.
    expect(zinc.count("offers")).toBe(3);
    expect(zinc.count("details")).toBe(3);
    expect(store.finished).toEqual([{ outcome: "saved", cost: 6 }]);
    expect(costs).toEqual([expect.objectContaining({ kind: "lookup_ideas", cents: 6 })]);
  });

  it("a list gift that doesn't qualify lets the next one be looked up, still stopping at the cap", async () => {
    store.s = capped();
    const gifts = listWorld(9, zinc);
    zinc.offers.set(asinOf(2), [rawOffer({ price: 9000 })]);
    store.in = inputs({ facts: [], round: ROUND, listGifts: gifts });
    slowOffers();

    expect(await runIdeas(roundReq(), deps())).toEqual({ status: "saved", count: 3 });

    expect(store.saved.map((i) => i.listItemId)).toEqual(["item-1", "item-3", "item-4"]);
    expect(zinc.count("offers")).toBe(4);
  });

  it("the capped pass starts no gift after its start window", async () => {
    store.s = capped();
    // The first three are over the allowance, and their replies take past the 31 s window.
    const gifts = listWorld(9, zinc);
    for (const i of [1, 2, 3]) zinc.offers.set(asinOf(i), [rawOffer({ price: 9000 })]);
    store.in = inputs({ facts: [], round: ROUND, listGifts: gifts });
    slowOffers(11000);

    expect(await runIdeas(roundReq(), deps())).toEqual({ status: "none" });
    expect(listOffers()).toBe(3);
  });

  describe("the capped pass's other stops", () => {
    it("the cost cap ends it mid-batch, charging only the calls made", async () => {
      store.s = capped({ runMaxCents: 2 });
      store.in = inputs({ facts: [], round: ROUND, listGifts: listWorld(9, zinc) });
      slowOffers();
      expect(await runIdeas(roundReq(), deps())).toEqual({ status: "saved", count: 2 });
      expect(listOffers()).toBe(2);
      expect(store.finished).toEqual([{ outcome: "saved", cost: 2 }]);
    });

    it("idea_list_lookups_max ends it across batches", async () => {
      store.s = capped({ listLookupsMax: 4 });
      store.in = inputs({ facts: [], round: ROUND, listGifts: listWorld(9, zinc, 9000) });
      slowOffers();
      expect(await runIdeas(roundReq(), deps())).toEqual({ status: "none" });
      expect(listOffers()).toBe(4);
    });

    it("a Zinc error on one gift lets the next batch take its place", async () => {
      store.s = capped();
      const gifts = listWorld(9, zinc);
      zinc.offers.set(asinOf(2), 500);
      store.in = inputs({ facts: [], round: ROUND, listGifts: gifts });
      slowOffers();
      expect(await runIdeas(roundReq(), deps())).toEqual({ status: "saved", count: 3 });
      expect(store.saved.map((i) => i.listItemId)).toEqual(["item-1", "item-3", "item-4"]);
      expect(listOffers()).toBe(4);
    });

    it("an error that isn't Zinc's ends it with no new batch, and the run fails", async () => {
      store.s = capped();
      store.in = inputs({ facts: [], round: ROUND, listGifts: listWorld(9, zinc) });
      slowOffers();
      const d = deps();
      // The second gift's turn at the rate limit fails with an error that isn't Zinc's.
      d.sleep = async () => {
        throw new TypeError("boom");
      };
      expect(await runIdeas(roundReq(), d)).toEqual({ status: "failed" });
      await new Promise((r) => setTimeout(r, 50));
      expect(listOffers()).toBe(1);
    });

    it("the deadline ends it with no new batch", async () => {
      store.s = capped();
      const gifts = listWorld(9, zinc, 9000);
      store.in = inputs({ facts: [], round: ROUND, listGifts: gifts });
      const controller = new AbortController();
      zinc.onCall = async (kind) => {
        if (kind !== "offers") return;
        controller.abort();
        await new Promise((r) => setTimeout(r, 10));
      };
      expect(await runIdeas(req({ roundId: "round-1", signal: controller.signal }), deps())).toEqual({ status: "deadline" });
      expect(listOffers()).toBe(1);
    });
  });

  it("when the AI finds nothing, the round keeps the capped list gifts and no more", async () => {
    store.s = capped();
    world([2000, 2000], { zinc, gateway });
    zinc.search.clear();
    store.in = inputs({ round: ROUND, listGifts: listWorld(9, zinc) });

    expect(await runIdeas(roundReq(), deps())).toEqual({ status: "saved", count: 3 });
    expect(gateway.messages).toBeGreaterThan(0);
    expect(store.saved.map((i) => i.listItemId)).toEqual(["item-1", "item-2", "item-3"]);
  });
});

describe("runIdeas: fewer candidates when fewer slots are open", () => {
  /** How many candidates the brainstorm prompt asked for. */
  const asked = () => Number(/Propose (\d+) distinct/.exec(gateway.bodies.find((b) => b.tools)?.system ?? "")?.[1]);
  /** Lookups of the AI's candidates: their searches plus offers of their products (P1..Pn), not list gifts'. */
  const candidateLookups = () => zinc.calls.filter((c) => c.kind === "search" || (c.kind === "offers" && /^P\d+$/.test(c.target))).length;

  it("AC-2: with every slot open the run asks for idea_candidates and looks each one up, as before", async () => {
    world(Array.from({ length: 8 }, () => 2000), { zinc, gateway });

    expect(await runIdeas(req(), deps())).toEqual({ status: "saved", count: 5 });

    expect(asked()).toBe(8);
    expect(zinc.count("search")).toBe(8);
    expect(candidateLookups()).toBe(16);
    expect(event("ideas.run")).toMatchObject({ candidates_asked: 8, candidates: 8 });
  });

  it("AC-3: with 3 list gifts kept and 2 slots open, the run asks for 6 candidates and makes 12 lookups for them, not 16", async () => {
    store.s = settings({ listKeepMax: 3 });
    // The AI answers with 8 anyway: only the 6 asked for are looked up.
    world(Array.from({ length: 8 }, () => 2000), { zinc, gateway });
    store.in = inputs({ round: ROUND, listGifts: listWorld(3, zinc) });

    expect(await runIdeas(roundReq(), deps())).toEqual({ status: "saved", count: 5 });

    expect(asked()).toBe(6);
    expect(zinc.count("search")).toBe(6);
    expect(candidateLookups()).toBe(12);
    expect(store.saved.map((i) => i.source)).toEqual(["list", "list", "list", "generated", "generated"]);
    expect(event("ideas.run")).toMatchObject({ list_kept: 3, candidates_asked: 6, candidates_returned: 8, candidates: 6 });
  });

  it("asks for at least idea_candidates_min when one slot is open", async () => {
    store.s = settings({ listMin: 5, candidatesPerOpenSlot: 2 });
    world(Array.from({ length: 8 }, () => 2000), { zinc, gateway });
    store.in = inputs({ round: ROUND, listGifts: listWorld(4, zinc) });

    expect(await runIdeas(roundReq(), deps())).toEqual({ status: "saved", count: 5 });

    expect(asked()).toBe(3);
    expect(zinc.count("search")).toBe(3);
  });

  it("never asks for more than idea_candidates, the ceiling, even with the floor set above it", async () => {
    store.s = settings({ candidatesPerOpenSlot: 3, candidatesMin: 12 });
    world(Array.from({ length: 10 }, () => 2000), { zinc, gateway });

    expect(await runIdeas(req(), deps())).toEqual({ status: "saved", count: 5 });

    expect(asked()).toBe(8);
    expect(zinc.count("search")).toBe(8);
  });

  it("settings that ask for no candidates skip the brainstorm and pay nothing for it", async () => {
    store.s = settings({ candidatesPerOpenSlot: 0, candidatesMin: 0 });
    world([2000, 2000], { zinc, gateway });

    expect(await runIdeas(req(), deps())).toEqual({ status: "none" });

    expect(gateway.messages).toBe(0);
    expect(zinc.calls).toEqual([]);
    expect(event("ideas.run")).toMatchObject({ candidates_asked: 0, cost_cents: 0 });
  });
});

describe("runIdeas: a list gift's own photo saves the lookup (T106)", () => {
  // As the store passes it on: the gift's own file in our list-photos bucket (ownStoredPhoto).
  const LIST_PHOTO = "https://abc.supabase.co/storage/v1/object/public/list-photos/0f8fad5b-d9cb-469f-a165-70867728950e.jpg";

  it("AC-1: a kept list gift with an https photo makes one Zinc call, the price check, and shows the list's photo", async () => {
    const [g] = listWorld(1, zinc);
    store.in = inputs({ facts: [], round: ROUND, listGifts: [{ ...g, imageUrl: LIST_PHOTO }] });

    expect(await runIdeas(roundReq(), deps())).toEqual({ status: "saved", count: 1 });

    expect(zinc.calls.map((c) => c.kind)).toEqual(["offers"]);
    expect(store.saved[0]).toMatchObject({ listItemId: "item-1", imageUrl: LIST_PHOTO });
    expect(store.finished).toEqual([{ outcome: "saved", cost: 1 }]);
  });

  it("AC-2: a kept list gift with no photo, or one that isn't https, still gets Zinc's", async () => {
    const [g] = listWorld(1, zinc);
    for (const imageUrl of [null, "http://localhost:54321/storage/v1/object/public/list-photos/item-1.jpg"]) {
      zinc.calls = [];
      store.in = inputs({ facts: [], round: ROUND, listGifts: [{ ...g, imageUrl }] });
      expect(await runIdeas(roundReq(), deps())).toEqual({ status: "saved", count: 1 });
      expect(zinc.calls.map((c) => c.kind)).toEqual(["offers", "details"]);
      expect(store.saved[0].imageUrl).toBe(`https://img.test/${asinOf(1)}.jpg`);
    }
  });

  it("AC-3: the lookup cost counts only the calls made", async () => {
    const [a, b, c] = listWorld(3, zinc);
    store.in = inputs({ facts: [], round: ROUND, listGifts: [{ ...a, imageUrl: LIST_PHOTO }, b, c] });

    expect(await runIdeas(roundReq(), deps())).toEqual({ status: "saved", count: 3 });

    expect(zinc.count("offers")).toBe(3);
    expect(zinc.count("details")).toBe(2);
    expect(store.finished).toEqual([{ outcome: "saved", cost: 5 }]);
    expect(costs).toEqual([expect.objectContaining({ kind: "lookup_ideas", cents: 5 })]);
  });

  it("the list's photo wins over the one a details reply carries, and a check-only gift gets it too", async () => {
    zinc.details.set("123", { status: "completed", product_id: "123", price: 2000, main_image: "https://img.test/e.jpg" });
    const etsy = gift(1, { url: "https://www.etsy.com/listing/123/mug", asin: null, imageUrl: LIST_PHOTO });
    const checked = gift(2, { url: "https://shop.example/blue-vase", asin: null, listPriceCents: 1500, imageUrl: "https://shop.example/vase.jpg" });
    zinc.orderable.add(checked.url);
    store.in = inputs({ facts: [], round: ROUND, listGifts: [etsy, checked] });

    expect(await runIdeas(roundReq(), deps())).toEqual({ status: "saved", count: 2 });

    expect(store.saved.map((i) => i.imageUrl)).toEqual([LIST_PHOTO, "https://shop.example/vase.jpg"]);
    expect(zinc.calls.map((c) => c.kind).sort()).toEqual(["check", "details"]);
  });
});

describe("runIdeas: photos and the price ceiling", () => {
  it("a photo call never runs past the cost cap, and a failed one keeps the idea", async () => {
    // An AI hit without a photo gets one details call.
    world([2000, 2000], { zinc, gateway });
    zinc.search.set("Acme thing 1", [{ product_id: "P1", title: "Acme thing 1", price: 2000, image: null }]);
    zinc.details.set("P1", { status: "completed", product_id: "P1", main_image: "https://img.test/details-P1.jpg" });
    expect(await runIdeas(req(), deps())).toEqual({ status: "saved", count: 2 });
    expect(store.saved.map((i) => i.imageUrl)).toEqual(["https://img.test/details-P1.jpg", "https://img.test/P2.jpg"]);
    expect(zinc.calls.filter((c) => c.kind === "details")).toEqual([expect.objectContaining({ target: "P1", retailer: "amazon" })]);

    // A failed photo call keeps the idea, with no photo.
    zinc.calls = [];
    zinc.details.set("P1", 500);
    expect(await runIdeas(req(), deps())).toEqual({ status: "saved", count: 2 });
    expect(store.saved[0]).toMatchObject({ retailerProductId: "P1", imageUrl: null });

    // With no room under the cap, no photo call is made and the ideas are still saved.
    zinc.calls = [];
    store.s = settings({ runMaxCents: 3 });
    store.in = inputs({ facts: [], round: ROUND, listGifts: listWorld(3, zinc) });
    expect(await runIdeas(roundReq(), deps())).toEqual({ status: "saved", count: 3 });
    expect(zinc.count("details")).toBe(0);
    expect(store.saved.map((i) => i.imageUrl)).toEqual([null, null, null]);
    expect(store.finished.at(-1)).toEqual({ outcome: "saved", cost: 3 });
  });

  it("an http photo is never kept", async () => {
    world([2000], { zinc, gateway });
    zinc.search.set("Acme thing 1", [{ product_id: "P1", title: "Acme thing 1", price: 2000, image: "http://img.test/P1.jpg" }]);
    zinc.details.set("P1", { status: "completed", product_id: "P1", main_image: "http://img.test/P1.jpg" });
    await runIdeas(req(), deps());
    expect(store.saved[0].imageUrl).toBeNull();
  });

  it("after Too pricey, the brainstorm searches under the ceiling and a total at or above it drops", async () => {
    world([2000, 1000], { zinc, gateway });
    // P1 totals 2660, P2 1580. The ceiling is 2660: P1 drops.
    store.in = inputs({ round: { ...ROUND, maxTotalCents: 2660 } });
    expect(await runIdeas(roundReq(), deps())).toEqual({ status: "saved", count: 1 });
    expect(gateway.bodies[0].content).toContain("Budget: $26.60");
    expect(store.saved.map((i) => i.retailerProductId)).toEqual(["P2"]);
    expect(event("ideas.candidate_dropped")).toMatchObject({ reason: "over_limit" });
  });
});

// ─── what each run cost ─────────

describe("runIdeas: recorded costs (ALL-144 AC-1, AC-2)", () => {
  const ai = () => costs.find((c) => c.kind === "ai_ideas");
  const lookups = () => costs.find((c) => c.kind === "lookup_ideas");
  const finishedCost = () => store.finished.at(-1)!.cost;
  const total = () => costs.reduce((sum, c) => sum + c.cents, 0);

  /** Answers the brainstorm or the rank with `reply` instead; everything else as usual. */
  function instead(which: "brainstorm" | "rank", reply: (init?: RequestInit) => Promise<Response>) {
    const usual = gateway.fetch;
    gateway.fetch = (async (url: string, init?: RequestInit) => {
      if (url.endsWith("/v1/models")) return usual(url, init);
      const isBrainstorm = Boolean(JSON.parse(String(init?.body)).tools);
      return isBrainstorm === (which === "brainstorm") ? reply(init) : usual(url, init);
    }) as typeof fetch;
  }
  const dropped = async (): Promise<Response> => {
    throw new TypeError("fetch failed");
  };
  const noUsage = async () => json({ content: [{ type: "text", text: "{}" }] });
  const unreadable = async () => new Response("<html>", { status: 200 });
  const pricedNotJson = (output_tokens: number) => async () =>
    json({ content: [{ type: "text", text: "not json" }], usage: { input_tokens: 0, output_tokens } });

  function expectBothParts() {
    expect(costs).toHaveLength(2);
    expect(Math.abs(total() - finishedCost())).toBeLessThanOrEqual(1);
  }

  it("a saved run records AI and lookups separately, and they add up to the run's cost", async () => {
    world([2000, 2000], { zinc, gateway });
    gateway.brainstormUsage = { input_tokens: 1234, output_tokens: 1001, server_tool_use: { web_search_requests: 3 } };
    expect(await runIdeas(req(), deps())).toEqual({ status: "saved", count: 2 });
    expect(costs).toEqual([
      // 1.234¢ + 10.01¢ + 3 searches, then the rank's 0.5¢ + 2¢: fractions kept.
      { userId: "user-1", kind: "ai_ideas", cents: expect.closeTo(16.744, 6), estimated: false, ideaRunId: "run-1" },
      { userId: "user-1", kind: "lookup_ideas", cents: 4, estimated: true, ideaRunId: "run-1" },
    ]);
    expectBothParts();
    expect(store.finished).toEqual([{ outcome: "saved", cost: 21 }]);
  });

  it("photo lookups count as lookups", async () => {
    store.in = inputs({ round: ROUND, listGifts: listWorld(3, zinc) });
    expect(await runIdeas(roundReq(), deps())).toEqual({ status: "saved", count: 3 });
    // No AI was used, so there's no AI row.
    expect(costs).toEqual([{ userId: "user-1", kind: "lookup_ideas", cents: 6, estimated: true, ideaRunId: "run-1" }]);
    expect(store.finished).toEqual([{ outcome: "saved", cost: 6 }]);
  });

  it("a run stopped by the cost cap records both", async () => {
    world([2000, 2000, 2000], { zinc, gateway });
    gateway.brainstormUsage = { input_tokens: 0, output_tokens: 9550, server_tool_use: { web_search_requests: 3 } };
    expect(await runIdeas(req(), deps())).toEqual({ status: "cost_cap" });
    expectBothParts();
    expect(ai()).toMatchObject({ cents: expect.closeTo(98.5, 6), estimated: false });
    expect(lookups()).toMatchObject({ cents: 1 });
  });

  it("a run stopped by the deadline while looking up records both, its AI cost exact", async () => {
    world([2000, 2000], { zinc, gateway });
    const controller = new AbortController();
    zinc.onCall = () => {
      controller.abort();
      throw new DOMException("aborted", "AbortError");
    };
    expect(await runIdeas(req({ signal: controller.signal }), deps())).toEqual({ status: "deadline" });
    expectBothParts();
    expect(ai()?.estimated).toBe(false);
  });

  it("a run that failed on an unreadable paid reply records its exact cost", async () => {
    instead("brainstorm", pricedNotJson(2000));
    expect(await runIdeas(req(), deps())).toEqual({ status: "failed" });
    expect(costs).toEqual([{ userId: "user-1", kind: "ai_ideas", cents: expect.closeTo(20, 6), estimated: false, ideaRunId: "run-1" }]);
    expect(finishedCost()).toBe(20);
    expect(event("ideas.run")).not.toHaveProperty("costUnknown");
  });

  it("a paid, unreadable reply stays exact even if the deadline passes as it arrives", async () => {
    const controller = new AbortController();
    instead("brainstorm", async () => {
      controller.abort();
      return pricedNotJson(2000)();
    });
    expect(await runIdeas(req({ signal: controller.signal }), deps())).toEqual({ status: "deadline" });
    expect(ai()).toMatchObject({ cents: expect.closeTo(20, 6), estimated: false });
  });

  it("paid, unreadable rank replies after a paid brainstorm count every reply", async () => {
    world([2000], { zinc, gateway });
    instead("rank", pricedNotJson(100));
    expect(await runIdeas(req(), deps())).toEqual({ status: "failed" });
    // The brainstorm's 14¢, then 1¢ for each of the two rank replies (one retry).
    expect(ai()).toMatchObject({ cents: expect.closeTo(16, 6), estimated: false });
    expectBothParts();
  });

  it("a brainstorm error swallowed after list gifts qualified still counts", async () => {
    store.in = inputs({ round: ROUND, listGifts: listWorld(1, zinc) });
    instead("brainstorm", pricedNotJson(2000));
    expect(await runIdeas(roundReq(), deps())).toEqual({ status: "saved", count: 1 });
    expectBothParts();
    expect(ai()).toMatchObject({ cents: expect.closeTo(20, 6), estimated: false });
  });

  it.each([
    ["its connection dropped", dropped],
    ["its body couldn't be read", unreadable],
    ["it couldn't be priced", noUsage],
  ])("an AI call marks the row estimated when %s, at 0 cents with nothing else spent", async (_why, reply) => {
    instead("brainstorm", reply);
    expect(await runIdeas(req(), deps())).toEqual({ status: "failed" });
    expect(costs).toEqual([{ userId: "user-1", kind: "ai_ideas", cents: 0, estimated: true, ideaRunId: "run-1" }]);
    expect(store.finished).toEqual([{ outcome: "failed", cost: 0 }]);
    expect(event("ideas.run")).toMatchObject({ costUnknown: true });
  });

  it.each([
    ["dropped", dropped],
    ["unpriced", noUsage],
  ])("a rank call that was %s after a paid brainstorm marks the row estimated", async (_why, reply) => {
    world([2000], { zinc, gateway });
    instead("rank", reply);
    expect(await runIdeas(req(), deps())).toEqual({ status: "failed" });
    expect(ai()).toMatchObject({ cents: expect.closeTo(14, 6), estimated: true });
    expectBothParts();
  });

  it("a dropped brainstorm swallowed after list gifts qualified marks the row estimated", async () => {
    store.in = inputs({ round: ROUND, listGifts: listWorld(1, zinc) });
    instead("brainstorm", dropped);
    expect(await runIdeas(roundReq(), deps())).toEqual({ status: "saved", count: 1 });
    expect(ai()).toMatchObject({ cents: 0, estimated: true });
  });

  it("an AI call cut off by its timeout marks the row estimated", async () => {
    store.s = settings({ aiTimeoutMs: 5 });
    instead("brainstorm", (init) => new Promise((_res, rej) => init?.signal?.addEventListener("abort", () => rej(init.signal!.reason))));
    expect(await runIdeas(req(), deps())).toEqual({ status: "failed" });
    expect(costs).toEqual([{ userId: "user-1", kind: "ai_ideas", cents: 0, estimated: true, ideaRunId: "run-1" }]);
  });

  it("an AI call cut off by the deadline marks the row estimated", async () => {
    const controller = new AbortController();
    instead("brainstorm", async () => {
      controller.abort();
      throw new DOMException("aborted", "AbortError");
    });
    expect(await runIdeas(req({ signal: controller.signal }), deps())).toEqual({ status: "deadline" });
    expect(costs).toEqual([{ userId: "user-1", kind: "ai_ideas", cents: 0, estimated: true, ideaRunId: "run-1" }]);
  });

  it.each([402, 429, 500, 503])("a brainstorm the Gateway refused (%i) writes no AI row", async (status) => {
    instead("brainstorm", async () => json({}, status));
    await runIdeas(req(), deps());
    expect(store.finished).toHaveLength(1);
    expect(costs).toEqual([]);
  });

  it.each([402, 429, 503])("a rank call the Gateway refused (%i) leaves the paid brainstorm exact", async (status) => {
    world([2000], { zinc, gateway });
    instead("rank", async () => json({}, status));
    await runIdeas(req(), deps());
    expect(ai()).toMatchObject({ cents: expect.closeTo(14, 6), estimated: false });
  });

  it("a refusal that arrives as the deadline passes isn't marked estimated", async () => {
    const controller = new AbortController();
    instead("brainstorm", async () => {
      controller.abort();
      return json({}, 429);
    });
    expect(await runIdeas(req({ signal: controller.signal }), deps())).toEqual({ status: "deadline" });
    expect(costs).toEqual([]);
  });

  it("a dropped price listing is free, so it records nothing", async () => {
    gateway.fetch = dropped as typeof fetch;
    expect(await runIdeas(req(), deps())).toEqual({ status: "failed" });
    expect(costs).toEqual([]);
  });

  it("an AI-only run writes no lookup row", async () => {
    gateway.ideas = [];
    expect(await runIdeas(req(), deps())).toEqual({ status: "none" });
    expect(costs.map((c) => c.kind)).toEqual(["ai_ideas"]);
  });

  it("a run refused before it started records nothing", async () => {
    store.refusal = "not_found";
    expect(await runIdeas(req(), deps())).toMatchObject({ status: "refused" });
    expect(costs).toEqual([]);
  });

  it("a run still records, once, when store.finish throws, and the error is unchanged", async () => {
    world([2000, 2000], { zinc, gateway });
    const boom = new Error("finish failed");
    store.finish = async () => {
      throw boom;
    };
    await expect(runIdeas(req(), deps())).rejects.toBe(boom);
    expect(costs.map((c) => c.kind)).toEqual(["ai_ideas", "lookup_ideas"]);
  });

  it.each([
    ["rejects", () => Promise.reject(new Error("recorder"))],
    [
      "throws",
      () => {
        throw new Error("recorder");
      },
    ],
  ])("a recorder that %s changes neither the outcome nor a thrown error", async (_how, recordCost) => {
    world([2000, 2000], { zinc, gateway });
    expect(await runIdeas(req(), { ...deps(), recordCost })).toEqual({ status: "saved", count: 2 });
    const boom = new Error("finish failed");
    store.finish = async () => {
      throw boom;
    };
    await expect(runIdeas(req(), { ...deps(), recordCost })).rejects.toBe(boom);
  });

  it("the run waits for its records", async () => {
    world([2000], { zinc, gateway });
    let done = 0;
    await runIdeas(req(), {
      ...deps(),
      recordCost: async () => {
        await new Promise((r) => setTimeout(r, 5));
        done++;
      },
    });
    expect(done).toBe(2);
  });
});

// ─── the tax rate for the person's address ─────────────────────────────────

describe("runIdeas: tax at the person's rate", () => {
  const noBudget = { occasions: [], baseBudgetCents: null, defaultBudgetCents: null };

  it.each([
    ["AC-2: a state rate with its buffer", { bps: 1057, source: "state" as const }, 529],
    ["AC-3: the flat rate", { bps: 800, source: "flat" as const }, 400],
    ["AC-7: a state with no sales tax", { bps: 0, source: "state" as const }, 0],
  ])("%s prices an AI idea's tax and total", async (_name, taxRate, tax) => {
    world([5000], { zinc, gateway });
    store.in = inputs({ ...noBudget, taxRate });
    await runIdeas(req(), deps());
    // $50.00 + $5.00 shipping + tax; no order fee since every buyer pays by card (planning 72).
    expect(store.saved[0]).toMatchObject({ priceCents: 5000, estTaxCents: tax, estTotalCents: 5000 + 500 + tax });
  });

  it("prices a list gift at the same rate", async () => {
    store.in = inputs({ facts: [], round: { ...ROUND, budgetCents: null }, listGifts: listWorld(1, zinc, 5000), taxRate: { bps: 1057, source: "state" } });
    await runIdeas(roundReq(), deps());
    expect(store.saved[0]).toMatchObject({ source: "list", estTaxCents: 529, estTotalCents: 5000 + 500 + 529 });
  });

  it("judges the budget at the rate: within at 8%, over at 10.57%", async () => {
    // 2000 + 500 shipping = 2500 before tax; a 2680 budget fits 160 of tax, not 211.
    world([2000], { zinc, gateway });
    const budget = { occasions: [{ rule: { kind: "birthday" as const, month: 12, day: 20 }, ownBudgetCents: 2680 }] };
    store.in = inputs({ ...budget, taxRate: { bps: 800, source: "flat" } });
    await runIdeas(req(), deps());
    expect(store.saved[0]).toMatchObject({ overBudget: false, estTotalCents: 2660 });
    store.in = inputs({ ...budget, taxRate: { bps: 1057, source: "state" } });
    await runIdeas(req(), deps());
    expect(store.saved[0]).toMatchObject({ overBudget: true, estTotalCents: 2711 });
  });

  it("AC-16: ideas.run says where the rate came from and nothing about the address", async () => {
    world([2000], { zinc, gateway });
    store.in = inputs({ taxRate: { bps: 775, source: "learned" } });
    await runIdeas(req(), deps());
    const run = event("ideas.run");
    expect(run).toMatchObject({ tax_source: "learned" });
    expect(Object.keys(run ?? {}).filter((k) => /state|zip|street|address|city/i.test(k))).toEqual([]);
  });

  it("AC-22: after saving, it re-prices the person's ideas once, catching an address saved during the run", async () => {
    world([2000], { zinc, gateway });
    await runIdeas(req(), deps());
    expect(store.repriced).toEqual([{ userId: "user-1", personId: "person-1" }]);
  });

  it("re-prices nothing when nothing was saved", async () => {
    world([2000], { zinc, gateway });
    store.ended = true;
    expect(await runIdeas(req({ roundId: "round-1" }), deps())).toEqual({ status: "none" });
    store.ended = false;
    store.in = inputs({ facts: [] });
    await runIdeas(req(), deps());
    expect(store.repriced).toEqual([]);
  });
});

/** Ideas `from`.. at these prices, each found by its own search, as world() makes them, but without setting the brainstorm. */
function more(from: number, prices: number[]): Idea[] {
  return prices.map((price, i) => {
    const n = from + i;
    zinc.search.set(`Acme thing ${n}`, [{ product_id: `P${n}`, title: `Acme thing ${n}`, price, image: `https://img.test/P${n}.jpg` }]);
    zinc.offers.set(`P${n}`, [rawOffer({ offer_id: `offer-${n}`, price })]);
    return { title: `Idea ${n}`, search: `Acme thing ${n}`, brand: "Acme", why: "fits" };
  });
}

describe("runIdeas: a short run tops up (T119)", () => {
  const topUp = (o: Partial<IdeaSettings> = {}) => settings({ topUpRoundsMax: 1, runMaxCents: 300, ...o });

  it("with fewer than idea_keep_min kept, brainstorms again for the open slots and ranks once over everything", async () => {
    store.s = topUp();
    gateway.brainstorms = [more(1, [2000]), more(2, [2000, 2000, 2000])];
    expect(await runIdeas(req(), deps())).toEqual({ status: "saved", count: 4 });
    expect(gateway.brainstormCount).toBe(2);
    expect(gateway.rankCount).toBe(1);
    expect(store.saved.map((i) => i.retailerProductId)).toEqual(["P1", "P2", "P3", "P4"]);
    // One rank call saw both brainstorms' finds, each under its own id.
    const rankPrompt = gateway.bodies.find((b) => !b.tools)!.content;
    expect([...rankPrompt.matchAll(/- id (c\d+):/g)].map((m) => m[1])).toEqual(["c1", "c2", "c3", "c4"]);
    // The top-up is told what was already tried, so it doesn't propose it again.
    const second = gateway.bodies.filter((b) => b.tools)[1].content;
    expect(second).toContain("Already suggested:\n- Idea 1");
    // 5 slots open less the 1 found: 4 slots at 3 a slot, capped at idea_candidates.
    expect(gateway.bodies.filter((b) => b.tools)[1].system).toContain("Propose 8 distinct");
    expect(event("ideas.run")).toMatchObject({ outcome: "saved", kept: 4, short: false, top_ups: 1, top_up_skipped: null });
  });

  it("the top-up's avoid titles are redacted like the rest: names and contact details never reach the AI", async () => {
    store.s = topUp();
    gateway.brainstorms = [
      [{ title: "Bob's fishing kit, call 614-867-5309", search: "Acme thing 1", brand: "Acme", why: "fits" }],
      more(2, [2000, 2000]),
    ];
    more(1, [2000]);
    await runIdeas(req(), deps());
    const second = gateway.bodies.filter((b) => b.tools)[1].content;
    expect(second).not.toContain("Bob");
    expect(second).not.toContain("867");
  });

  it("a run that kept idea_keep_min makes no top-up", async () => {
    store.s = topUp();
    gateway.brainstorms = [more(1, [2000, 2000, 2000])];
    expect(await runIdeas(req(), deps())).toEqual({ status: "saved", count: 3 });
    expect(gateway.brainstormCount).toBe(1);
    expect(event("ideas.run")).toMatchObject({ top_ups: 0, short: false });
  });

  it("idea_topup_rounds_max 0 is the off switch: a short run saves what it has, as before", async () => {
    store.s = topUp({ topUpRoundsMax: 0 });
    gateway.brainstorms = [more(1, [2000]), more(2, [2000, 2000])];
    expect(await runIdeas(req(), deps())).toEqual({ status: "saved", count: 1 });
    expect(gateway.brainstormCount).toBe(1);
    expect(event("ideas.run")).toMatchObject({ short: true, top_ups: 0 });
  });

  it("tops up at most idea_topup_rounds_max times", async () => {
    store.s = topUp({ topUpRoundsMax: 2 });
    gateway.brainstorms = [more(1, [2000]), more(2, [9999]), more(3, [9999]), more(4, [2000, 2000])];
    // The budget is $30: 9999 is past the allowance, so the top-ups find nothing.
    expect(await runIdeas(req(), deps())).toEqual({ status: "saved", count: 1 });
    expect(gateway.brainstormCount).toBe(3);
    expect(event("ideas.run")).toMatchObject({ short: true, top_ups: 2 });
  });

  it("a run whose first brainstorm found nothing tops up too", async () => {
    store.s = topUp();
    gateway.brainstorms = [more(1, [9999]), more(2, [2000, 2000, 2000])];
    expect(await runIdeas(req(), deps())).toEqual({ status: "saved", count: 3 });
    expect(store.saved.map((i) => i.retailerProductId)).toEqual(["P2", "P3", "P4"]);
  });

  it("a top-up that lands on a product already found keeps it once", async () => {
    store.s = topUp();
    gateway.brainstorms = [more(1, [2000]), [{ title: "Same again", search: "Acme thing 1", brand: "Acme", why: "fits" }, ...more(2, [2000])]];
    expect(await runIdeas(req(), deps())).toEqual({ status: "saved", count: 2 });
    expect(store.saved.map((i) => i.retailerProductId)).toEqual(["P1", "P2"]);
  });

  describe("the cost cap", () => {
    it("no top-up when the last brainstorm's cost plus the rank's worst case wouldn't fit; the run still ranks and saves", async () => {
      // 14¢ brainstorm + 2¢ of lookups; the rank's worst case is about 61¢. 16 + 14 + 61 > 85, but 16 + 61 fits.
      store.s = topUp({ runMaxCents: 85 });
      gateway.brainstorms = [more(1, [2000]), more(2, [2000, 2000])];
      expect(await runIdeas(req(), deps())).toEqual({ status: "saved", count: 1 });
      expect(gateway.brainstormCount).toBe(1);
      expect(gateway.rankCount).toBe(1);
      expect(event("ideas.run")).toMatchObject({ top_ups: 0, top_up_skipped: "cost" });
    });

    it("the top-up's lookups stop where the rank still fits, so the run ranks, saves and stays under the cap", async () => {
      store.s = topUp({ runMaxCents: 100 });
      gateway.brainstorms = [more(1, [2000]), more(2, [2000, 2000, 2000, 2000, 2000, 2000, 2000, 2000])];
      const outcome = await runIdeas(req(), deps());
      expect(outcome.status).toBe("saved");
      expect(gateway.rankCount).toBe(1);
      // Fewer lookups than the top-up's 8 candidates would take (2 each).
      expect(zinc.count("search") + zinc.count("offers")).toBeLessThan(2 + 16);
      expect(store.finished.at(-1)!.cost).toBeLessThanOrEqual(100);
    });
  });

  describe("time", () => {
    it("no top-up with less than idea_topup_min_ms left before the run must rank and fetch photos", async () => {
      // The run's worst case is 241 s: 2 AI + 3 Zinc timeouts and the list pass's 61 s + one photo timeout.
      // It must stop topping up 75 s (one AI and one Zinc timeout) before that: at 166 s. At 100 s, 66 s are left.
      store.s = topUp();
      gateway.onBrainstorm = (n) => {
        if (n === 1) t += 100_000;
      };
      gateway.brainstorms = [more(1, [2000]), more(2, [2000, 2000])];
      expect(await runIdeas(req(), deps())).toEqual({ status: "saved", count: 1 });
      expect(gateway.brainstormCount).toBe(1);
      expect(event("ideas.run")).toMatchObject({ top_ups: 0, top_up_skipped: "time" });
    });

    it("a top-up still going at its window's end makes no more lookups, and the run ranks what it found", async () => {
      store.s = topUp();
      gateway.onBrainstorm = (n) => {
        if (n === 2) t += 175_000;
      };
      gateway.brainstorms = [more(1, [2000]), more(2, [2000, 2000])];
      expect(await runIdeas(req(), deps())).toEqual({ status: "saved", count: 1 });
      expect(zinc.calls.filter((c) => c.kind === "search").map((c) => c.target)).toEqual(["Acme thing 1"]);
      expect(gateway.rankCount).toBe(1);
    });

    it("the run's own signal ending during a top-up ends the run at its deadline, with no lookup after it", async () => {
      store.s = topUp();
      const controller = new AbortController();
      gateway.onBrainstorm = (n) => {
        if (n === 2) controller.abort();
      };
      gateway.brainstorms = [more(1, [2000]), more(2, [2000, 2000])];
      expect(await runIdeas(req({ signal: controller.signal }), deps())).toEqual({ status: "deadline" });
      expect(zinc.calls.filter((c) => c.kind === "search").map((c) => c.target)).toEqual(["Acme thing 1"]);
      expect(gateway.rankCount).toBe(0);
    });

    it("a lookup in flight when the top-up's window closes is cut off as stopped, not a Zinc failure: a run that found nothing ends none", async () => {
      // About 1.5 s (real time) left in the window when the top-up starts; its search never answers.
      store.s = topUp({ topUpMinMs: 1000 });
      gateway.onBrainstorm = (n) => {
        if (n === 1) t += 164_500;
      };
      gateway.brainstorms = [more(1, [9999]), more(2, [2000])];
      zinc.hang.add("Acme thing 2");
      expect(await runIdeas(req(), deps())).toEqual({ status: "none" });
      expect(zinc.calls.filter((c) => c.target === "Acme thing 2")).toHaveLength(1);
      expect(events().filter((e) => e.event === "ideas.candidate_dropped" && e.reason === "vendor_error")).toEqual([]);
      expect(event("ideas.run")).toMatchObject({ top_ups: 1, outcome: "none" });
    });
  });

  it("a top-up that costs more than its guess and leaves no room for the rank still saves what the run found, unranked", async () => {
    // 14¢ brainstorm + 2¢ of lookups, and room for a 14¢ top-up plus the rank's ~61¢. The top-up costs 33¢.
    store.s = topUp({ runMaxCents: 100 });
    gateway.onBrainstorm = (n) => {
      if (n === 2) gateway.brainstormUsage = { input_tokens: 0, output_tokens: 3000, server_tool_use: { web_search_requests: 3 } };
    };
    gateway.brainstorms = [more(1, [2000]), more(2, [2000, 2000])];
    expect(await runIdeas(req(), deps())).toEqual({ status: "saved", count: 1 });
    expect(gateway.rankCount).toBe(0);
    expect(store.saved).toMatchObject([{ retailerProductId: "P1", reason: "fits" }]);
    expect(store.finished.at(-1)!.cost).toBeLessThanOrEqual(100);
    expect(event("ideas.run")).toMatchObject({ top_ups: 1, unranked: true });
  });

  it("a round run tops up the same way", async () => {
    store.s = topUp();
    store.in = inputs({ round: { occasion: "birthday", occasionDate: "2026-12-20", shipByDeadline: "2026-12-10", budgetCents: 3000, maxTotalCents: null } });
    gateway.brainstorms = [more(1, [2000]), more(2, [2000, 2000])];
    expect(await runIdeas(req({ roundId: "round-1" }), deps())).toEqual({ status: "saved", count: 3 });
    expect(gateway.brainstormCount).toBe(2);
  });
});

describe("runIdeas: a Zinc 429 on an idea lookup is tried again (T119)", () => {
  it("retried after idea_zinc_429_wait_ms, it succeeds, and the retry is charged and rate-limited like any lookup", async () => {
    store.s = settings({ zinc429Retries: 2, zinc429WaitMs: 1000 });
    world([2000, 2000, 2000], { zinc, gateway });
    zinc.first.set("Acme thing 2", [429]);
    expect(await runIdeas(req(), deps())).toEqual({ status: "saved", count: 3 });
    const tries = zinc.calls.filter((c) => c.target === "Acme thing 2");
    expect(tries).toHaveLength(2);
    expect(tries[1].at - tries[0].at).toBeGreaterThanOrEqual(1000);
    // 3 searches, 1 retry and 3 offers.
    expect(costs.find((c) => c.kind === "lookup_ideas")?.cents).toBe(7);
    expect(event("ideas.run")).toMatchObject({ zinc_429_retries: 1 });
    expect(events().filter((e) => e.event === "ideas.candidate_dropped")).toEqual([]);
  });

  it("gives up after idea_zinc_429_retries, the wait doubling, and drops the candidate as before", async () => {
    store.s = settings({ zinc429Retries: 2, zinc429WaitMs: 1000 });
    world([2000, 2000, 2000], { zinc, gateway });
    zinc.first.set("Acme thing 2", [429, 429, 429]);
    expect(await runIdeas(req(), deps())).toEqual({ status: "saved", count: 2 });
    const tries = zinc.calls.filter((c) => c.target === "Acme thing 2");
    expect(tries).toHaveLength(3);
    expect(tries[2].at - tries[1].at).toBeGreaterThanOrEqual(2000);
    expect(event("ideas.candidate_dropped")).toMatchObject({ reason: "vendor_error", kind: "unavailable" });
  });

  it("only a 429 is retried: a 500 drops the candidate on its first try", async () => {
    store.s = settings({ zinc429Retries: 2, zinc429WaitMs: 1000 });
    world([2000, 2000, 2000], { zinc, gateway });
    zinc.first.set("Acme thing 2", [500]);
    expect(await runIdeas(req(), deps())).toEqual({ status: "saved", count: 2 });
    expect(zinc.calls.filter((c) => c.target === "Acme thing 2")).toHaveLength(1);
  });

  it("no retry waits once the run's signal has ended", async () => {
    store.s = settings({ zinc429Retries: 2, zinc429WaitMs: 1000 });
    world([2000], { zinc, gateway });
    zinc.first.set("Acme thing 1", [429]);
    const controller = new AbortController();
    zinc.onCall = () => controller.abort();
    expect(await runIdeas(req({ signal: controller.signal }), deps())).toEqual({ status: "deadline" });
    expect(zinc.calls).toHaveLength(1);
    expect(event("ideas.run")).toMatchObject({ zinc_429_retries: 0 });
  });

  it("idea_zinc_429_retries 0 is the off switch", async () => {
    store.s = settings({ zinc429Retries: 0 });
    world([2000, 2000, 2000], { zinc, gateway });
    zinc.first.set("Acme thing 2", [429]);
    expect(await runIdeas(req(), deps())).toEqual({ status: "saved", count: 2 });
    expect(zinc.calls.filter((c) => c.target === "Acme thing 2")).toHaveLength(1);
  });

  it("a retry never passes the cost cap", async () => {
    // 95.5¢ of output plus 3¢ of searches leaves room for one 1¢ lookup: the retry isn't paid for.
    store.s = settings({ zinc429Retries: 2 });
    world([2000], { zinc, gateway });
    gateway.brainstormUsage = { input_tokens: 0, output_tokens: 9550, server_tool_use: { web_search_requests: 3 } };
    zinc.first.set("Acme thing 1", [429]);
    expect(await runIdeas(req(), deps())).toEqual({ status: "cost_cap" });
    expect(zinc.calls).toHaveLength(1);
    expect(store.finished).toEqual([{ outcome: "cost_cap", cost: 100 }]);
  });
});

describe("runIdeas: Walmart when Amazon has no hit naming the brand (T124)", () => {
  const WID = "995428652";
  const searches = (retailer: string) => zinc.calls.filter((c) => c.kind === "search" && c.retailer === retailer).map((c) => c.target);
  /** Candidate 1's Amazon search finds only another maker's product. */
  const amazonMisses = () => zinc.search.set("Acme thing 1", [{ product_id: "P9", title: "Other maker thing 1", price: 2000 }]);
  /** Walmart has Acme's: a numeric item id, and no photo or link, as Zinc's test data has. */
  const walmartHas = () => {
    zinc.walmartSearch.set("Acme thing 1", [
      { product_id: "W-not-numeric", title: "Acme thing 1 in a box", price: 1900 },
      { product_id: "111", title: "Lid for Acme thing 1", price: 500, image: null },
      { product_id: WID, title: "Acme Thing 1, Blue", price: 1900, image: null },
    ]);
    zinc.offers.set(WID, [rawOffer({ offer_id: "w-offer", price: 1900, seller: { name: "Walmart.com", first_party: true } })]);
    zinc.details.set(WID, { status: "completed", product_id: WID, title: "Acme Thing 1, Blue", main_image: "https://img.test/w.jpg" });
  };
  beforeEach(() => {
    store.s = settings({ walmartFallback: true });
  });

  it("an Amazon hit naming the brand makes no Walmart search", async () => {
    world([2000], { zinc, gateway });
    expect(await runIdeas(req(), deps())).toEqual({ status: "saved", count: 1 });
    expect(searches("amazon")).toEqual(["Acme thing 1"]);
    expect(searches("walmart")).toEqual([]);
    expect(store.saved[0]).toMatchObject({ retailer: "amazon", productUrl: "https://www.amazon.com/dp/P1" });
    expect(event("ideas.walmart_fallback")).toBeUndefined();
    expect(event("ideas.run")).toMatchObject({ walmart_searches: 0, walmart_finds: 0 });
  });

  it("an Amazon miss with a Walmart hit naming the brand is priced through Walmart's offers and saved as Walmart's", async () => {
    world([2000], { zinc, gateway });
    amazonMisses();
    walmartHas();
    expect(await runIdeas(req(), deps())).toEqual({ status: "saved", count: 1 });
    expect(searches("walmart")).toEqual(["Acme thing 1"]);
    // Only the brand's own hit is priced: never Amazon's other maker, a look-alike, or an id a link can't be built from.
    expect(zinc.calls.filter((c) => c.kind === "offers").map((c) => [c.target, c.retailer])).toEqual([[WID, "walmart"]]);
    // No photo in the hit, so one details call at Walmart.
    expect(zinc.calls.filter((c) => c.kind === "details").map((c) => [c.target, c.retailer])).toEqual([[WID, "walmart"]]);
    expect(store.saved[0]).toMatchObject({
      title: "Acme Thing 1, Blue",
      retailer: "walmart",
      productUrl: `https://www.walmart.com/ip/${WID}`,
      retailerProductId: WID,
      offerId: "w-offer",
      sellerName: "Walmart.com",
      firstParty: true,
      priceCents: 1900,
      estShippingCents: 500,
      estTaxCents: 152,
      estTotalCents: 2552,
      arriveBy: "2026-11-22",
      overBudget: false,
      imageUrl: "https://img.test/w.jpg",
      source: "generated",
    });
    expect(event("ideas.walmart_fallback")).toEqual(expect.objectContaining({ run_id: "run-1", outcome: "found", hits: 2 }));
    expect(event("ideas.run")).toMatchObject({ walmart_searches: 1, walmart_finds: 1 });
    // Amazon's search, Walmart's search, Walmart's offers, the photo: 4 lookups.
    expect(costs.find((c) => c.kind === "lookup_ideas")).toMatchObject({ cents: 4 });
  });

  it("a Walmart find is judged like an Amazon one: a product given or rejected (walmart:id) is dropped", async () => {
    world([2000], { zinc, gateway });
    amazonMisses();
    walmartHas();
    store.in = inputs({ excluded: [`walmart:${WID}`] });
    expect(await runIdeas(req(), deps())).toEqual({ status: "none" });
    expect(event("ideas.candidate_dropped")).toMatchObject({ reason: "given_or_rejected" });
    expect(event("ideas.walmart_fallback")).toMatchObject({ outcome: "given_or_rejected", hits: 2 });
  });

  it("a Walmart find that can't arrive in time is dropped as late", async () => {
    world([2000], { zinc, gateway });
    amazonMisses();
    walmartHas();
    zinc.offers.set(WID, [rawOffer({ price: 1900, shipping_options: [{ price: 500, delivery_days: { min: 30, max: 40 } }] })]);
    expect(await runIdeas(req(), deps())).toEqual({ status: "none" });
    expect(event("ideas.candidate_dropped")).toMatchObject({ reason: "late" });
  });

  it("both stores missing drops the candidate as not_found after one Walmart search, with Walmart's hit count", async () => {
    world([2000, 2000], { zinc, gateway });
    amazonMisses();
    zinc.walmartSearch.set("Acme thing 1", [{ product_id: "222", title: "Other maker thing 1", price: 2000 }]);
    expect(await runIdeas(req(), deps())).toEqual({ status: "saved", count: 1 });
    expect(searches("walmart")).toEqual(["Acme thing 1"]);
    expect(zinc.calls.filter((c) => c.kind === "offers").map((c) => c.target)).toEqual(["P2"]);
    const dropped = events().filter((e) => e.event === "ideas.candidate_dropped");
    expect(dropped).toEqual([expect.objectContaining({ reason: "not_found", hits: 1, brand_mismatch: true, look_alikes: 0, walmart_hits: 1 })]);
    expect(event("ideas.walmart_fallback")).toMatchObject({ outcome: "not_found", hits: 1 });
    expect(event("ideas.run")).toMatchObject({ walmart_searches: 1, walmart_finds: 0 });
    // Ids and counts only (E6).
    for (const e of events().filter((x) => x.event === "ideas.walmart_fallback" || x.event === "ideas.candidate_dropped")) {
      expect(JSON.stringify(e)).not.toMatch(/thing|maker|Acme/i);
    }
  });

  it("with the setting off, an Amazon miss is dropped with no Walmart search", async () => {
    store.s = settings({ walmartFallback: false });
    world([2000], { zinc, gateway });
    amazonMisses();
    walmartHas();
    expect(await runIdeas(req(), deps())).toEqual({ status: "none" });
    expect(searches("walmart")).toEqual([]);
    expect(event("ideas.candidate_dropped")).toEqual(expect.objectContaining({ reason: "not_found", hits: 1 }));
    expect(event("ideas.candidate_dropped")).not.toHaveProperty("walmart_hits");
    expect(event("ideas.walmart_fallback")).toBeUndefined();
  });

  it("at the run's cost cap no Walmart search is made", async () => {
    // A 14¢ brainstorm and Amazon's 1¢ search reach the 15¢ cap.
    store.s = settings({ walmartFallback: true, runMaxCents: 15 });
    world([2000], { zinc, gateway });
    amazonMisses();
    walmartHas();
    expect(await runIdeas(req(), deps())).toEqual({ status: "cost_cap" });
    expect(searches("amazon")).toEqual(["Acme thing 1"]);
    expect(searches("walmart")).toEqual([]);
    expect(store.finished).toEqual([{ outcome: "cost_cap", cost: 15 }]);
    expect(event("ideas.walmart_fallback")).toMatchObject({ outcome: "stopped", hits: null });
    expect(event("ideas.run")).toMatchObject({ walmart_searches: 0, walmart_finds: 0 });
  });

  // Amazon answered, so a Walmart error only means Walmart can't help: not found (T125).
  it("a Walmart search error drops the candidate as not_found, and logs the error with its status", async () => {
    world([2000, 2000], { zinc, gateway });
    amazonMisses();
    zinc.walmartSearch.set("Acme thing 1", 503);
    expect(await runIdeas(req(), deps())).toEqual({ status: "saved", count: 1 });
    expect(store.saved.map((i) => i.retailerProductId)).toEqual(["P2"]);
    expect(event("ideas.candidate_dropped")).toMatchObject({ reason: "not_found", hits: 1, brand_mismatch: true });
    expect(event("ideas.candidate_dropped")).not.toHaveProperty("walmart_hits");
    expect(event("ideas.walmart_fallback")).toMatchObject({ outcome: "error", kind: "unavailable", status: 503, hits: null });
  });

  it("with nothing found, a Walmart error ends the run none, not failed, so it isn't tried again", async () => {
    world([2000], { zinc, gateway });
    amazonMisses();
    zinc.walmartSearch.set("Acme thing 1", 503);
    expect(await runIdeas(req(), deps())).toEqual({ status: "none" });
    expect(store.finished).toEqual([{ outcome: "none", cost: expect.any(Number) }]);
    expect(event("ideas.run")).toMatchObject({ outcome: "none" });
    expect(event("ideas.run")).not.toHaveProperty("error");
  });

  it("a Walmart offers error after its search found the brand is not_found too, with Walmart's hit count", async () => {
    world([2000], { zinc, gateway });
    amazonMisses();
    walmartHas();
    zinc.offers.set(WID, 500);
    expect(await runIdeas(req(), deps())).toEqual({ status: "none" });
    expect(event("ideas.candidate_dropped")).toMatchObject({ reason: "not_found", walmart_hits: 2 });
    expect(event("ideas.walmart_fallback")).toMatchObject({ outcome: "error", status: 500, hits: 2 });
  });

  it.each([401, 403])("a Walmart %i never raises the Zinc key alert", async (status) => {
    world([2000], { zinc, gateway });
    amazonMisses();
    zinc.walmartSearch.set("Acme thing 1", status);
    expect(await runIdeas(req(), deps())).toEqual({ status: "none" });
    expect(event("ideas.zinc_unauthorized")).toBeUndefined();
    expect(event("ideas.walmart_fallback")).toMatchObject({ outcome: "error", kind: "unauthorized", status });
  });

  it("a Walmart find's photo lookup refused 401 doesn't raise the key alert either", async () => {
    world([2000], { zinc, gateway });
    amazonMisses();
    walmartHas();
    zinc.details.set(WID, 401);
    expect(await runIdeas(req(), deps())).toEqual({ status: "saved", count: 1 });
    expect(store.saved[0]).toMatchObject({ retailer: "walmart", imageUrl: null });
    expect(event("ideas.zinc_unauthorized")).toBeUndefined();
  });

  it("an Amazon error keeps today's behaviour: vendor_error, a failed run, and a 401 raises the alert", async () => {
    world([2000], { zinc, gateway });
    zinc.search.set("Acme thing 1", 401);
    expect(await runIdeas(req(), deps())).toEqual({ status: "failed" });
    expect(searches("walmart")).toEqual([]);
    expect(event("ideas.candidate_dropped")).toMatchObject({ reason: "vendor_error", kind: "unauthorized" });
    expect(event("ideas.zinc_unauthorized")).toMatchObject({ alert: true });
  });

  it("a Walmart find quoted free below Walmart's minimum counts the shipping estimate in its total (T125)", async () => {
    store.s = settings({ walmartFallback: true, walmartFreeShippingFromCents: 3500, walmartShippingCents: 699 });
    world([2000], { zinc, gateway });
    amazonMisses();
    walmartHas();
    zinc.offers.set(WID, [rawOffer({ offer_id: "w-offer", price: 1900, shipping_options: [{ price: 0, delivery_days: { min: 2, max: 4 } }] })]);
    expect(await runIdeas(req(), deps())).toEqual({ status: "saved", count: 1 });
    // 1900 + 699 shipping + 152 tax.
    expect(store.saved[0]).toMatchObject({ retailer: "walmart", priceCents: 1900, estShippingCents: 699, estTotalCents: 2751 });
  });

  it("a Walmart find at or over its minimum keeps free shipping", async () => {
    store.s = settings({ walmartFallback: true, walmartFreeShippingFromCents: 1900, walmartShippingCents: 699 });
    world([2000], { zinc, gateway });
    amazonMisses();
    walmartHas();
    zinc.offers.set(WID, [rawOffer({ offer_id: "w-offer", price: 1900, shipping_options: [{ price: 0, delivery_days: { min: 2, max: 4 } }] })]);
    expect(await runIdeas(req(), deps())).toEqual({ status: "saved", count: 1 });
    expect(store.saved[0]).toMatchObject({ estShippingCents: 0, estTotalCents: 2052 });
  });

  it("a Walmart find of a product already kept from the list is offered once", async () => {
    const mug: ListGift = { itemId: "item-w", name: "Their mug", url: `https://www.walmart.com/ip/${WID}`, asin: null, listPriceCents: null, imageUrl: null };
    // List gifts are offered in rounds; the list cap leaves room for the brainstorm.
    store.s = settings({ walmartFallback: true, listKeepMax: 1 });
    store.in = inputs({ round: ROUND, listGifts: [mug] });
    world([2000], { zinc, gateway });
    amazonMisses();
    walmartHas();
    expect(await runIdeas(req({ roundId: "round-1" }), deps())).toEqual({ status: "saved", count: 1 });
    expect(store.saved).toMatchObject([{ source: "list", listItemId: "item-w" }]);
    expect(event("ideas.candidate_dropped")).toMatchObject({ reason: "duplicate" });
  });
});

describe("runIdeas: why a candidate wasn't found (T119)", () => {
  it("ideas.candidate_dropped says how many hits Zinc gave and whether only the brand missed, never the text", async () => {
    world([2000, 2000, 2000], { zinc, gateway });
    zinc.search.set("Acme thing 1", []);
    zinc.search.set("Acme thing 2", [{ product_id: "P2", title: "Other maker thing 2", price: 2000 }]);
    zinc.search.set("Acme thing 3", [
      { product_id: "L1", title: "Replacement Lid for Acme thing 3", price: 2000 },
      { product_id: "L2", title: "Acme thing 3 Dupe", price: 2000 },
      { product_id: "L3", title: "Other maker thing 3", price: 2000 },
    ]);
    await runIdeas(req(), deps());
    const notFound = events().filter((e) => e.event === "ideas.candidate_dropped" && e.reason === "not_found");
    expect(notFound.map((e) => [e.hits, e.brand_mismatch, e.look_alikes]).sort()).toEqual([
      [0, false, 0],
      [1, true, 0],
      [3, true, 2],
    ]);
    for (const e of notFound) expect(JSON.stringify(e)).not.toMatch(/thing|maker|Acme|lid|dupe/i);
    // A look-alike is never priced: no offers lookup for L1 or L2.
    expect(zinc.calls.filter((c) => c.kind === "offers").map((c) => c.target)).toEqual([]);
  });

  it("a search without the brand gets it in front, and a hit spelling the brand differently is kept", async () => {
    world([2000], { zinc, gateway });
    gateway.ideas[0] = { title: "Idea 1", search: "dutch oven", brand: "Le Creuset", why: "fits" };
    zinc.search.set("Le Creuset dutch oven", [
      { product_id: "P0", title: "Lodge Enameled Dutch Oven", price: 2000 },
      { product_id: "P1", title: "LeCreuset™ Signature Dutch Oven", price: 2000, image: "https://img.test/P1.jpg" },
    ]);
    expect(await runIdeas(req(), deps())).toEqual({ status: "saved", count: 1 });
    expect(zinc.calls.filter((c) => c.kind === "search").map((c) => c.target)).toEqual(["Le Creuset dutch oven"]);
    expect(zinc.calls.filter((c) => c.kind === "offers").map((c) => c.target)).toEqual(["P1"]);
  });
});

describe("runIdeas: a list gift's quote is reused within list_quote_reuse_hours", () => {
  const HOUR = 3_600_000;
  const reuse = () => events().filter((e) => e.event === "ideas.list_quote_reuse");
  const again = () => {
    zinc.calls = [];
    costs = [];
    store.finished = [];
    log.mockClear();
  };
  beforeEach(() => {
    store.s = settings({ listQuoteReuseHours: 24 });
  });

  it("a second run within the window asks Zinc nothing for the same gifts and charges nothing for them", async () => {
    store.in = inputs({ facts: [], round: ROUND, listGifts: listWorld(3, zinc) });
    expect(await runIdeas(roundReq(), deps())).toEqual({ status: "saved", count: 3 });
    // Three offers lookups and three photos.
    expect(zinc.calls).toHaveLength(6);
    expect(reuse()).toEqual([{ event: "ideas.list_quote_reuse", at: expect.any(String), run_id: "run-1", hits: 0, looked_up: 3 }]);
    // One read for the whole list.
    expect(store.quoteReads).toBe(1);
    const first = store.saved;

    again();
    t += 23 * HOUR;
    expect(await runIdeas(roundReq(), deps())).toEqual({ status: "saved", count: 3 });
    expect(zinc.calls).toEqual([]);
    expect(costs).toEqual([]);
    expect(store.finished).toEqual([{ outcome: "saved", cost: 0 }]);
    // The same prices, delivery and photos as the run that looked them up.
    expect(store.saved).toEqual(first);
    expect(reuse()).toEqual([{ event: "ideas.list_quote_reuse", at: expect.any(String), run_id: "run-1", hits: 3, looked_up: 0 }]);
  });

  it("past the window it asks Zinc again and charges for it", async () => {
    store.in = inputs({ facts: [], round: ROUND, listGifts: listWorld(2, zinc) });
    await runIdeas(roundReq(), deps());
    again();
    t += 24 * HOUR + 1;
    expect(await runIdeas(roundReq(), deps())).toEqual({ status: "saved", count: 2 });
    expect(zinc.count("offers")).toBe(2);
    expect(zinc.count("details")).toBe(2);
    expect(costs).toEqual([{ userId: "user-1", kind: "lookup_ideas", cents: 4, estimated: true, ideaRunId: "run-1" }]);
    expect(reuse()).toMatchObject([{ hits: 0, looked_up: 2 }]);
  });

  it("0 turns reuse off: every run asks Zinc, and nothing is kept", async () => {
    store.s = settings({ listQuoteReuseHours: 0 });
    store.in = inputs({ facts: [], round: ROUND, listGifts: listWorld(2, zinc) });
    await runIdeas(roundReq(), deps());
    again();
    t += HOUR;
    await runIdeas(roundReq(), deps());
    expect(zinc.count("offers")).toBe(2);
    expect(store.quotes.size).toBe(0);
    expect(reuse()).toEqual([]);
  });

  it("reused gifts don't count against idea_list_lookups_max, so later gifts get looked up", async () => {
    store.s = settings({ listQuoteReuseHours: 24, listLookupsMax: 2 });
    store.in = inputs({ facts: [], round: ROUND, listGifts: listWorld(4, zinc) });
    expect(await runIdeas(roundReq(), deps())).toEqual({ status: "saved", count: 2 });
    again();
    t += HOUR;
    expect(await runIdeas(roundReq(), deps())).toEqual({ status: "saved", count: 4 });
    expect(zinc.calls.filter((c) => c.kind === "offers").map((c) => c.target)).toEqual([asinOf(3), asinOf(4)]);
  });

  it("past idea_list_lookups_max only gifts with a kept quote start, with the list cap on too", async () => {
    // The cap on (T105): batches of 3 less those qualified. 12 gifts, the max at 10.
    store.s = settings({ listQuoteReuseHours: 24, listLookupsMax: 10, listKeepMax: 3 });
    const gifts = listWorld(12, zinc);
    // Gifts 1-10 don't arrive in time; 11 and 12 were kept by an earlier run.
    for (let i = 1; i <= 10; i++) zinc.offers.set(asinOf(i), [rawOffer({ offer_id: `late-${i}`, shipping_options: [{ price: 500, delivery_days: { min: 40, max: 50 } }] })]);
    // An earlier run kept quotes for 11 and 12 only.
    store.in = inputs({ facts: [], round: ROUND, listGifts: [gifts[10], gifts[11]] });
    await runIdeas(roundReq(), deps());
    expect(store.quotes.size).toBe(2);

    again();
    t += HOUR;
    store.in = inputs({ facts: [], round: ROUND, listGifts: gifts });
    expect(await runIdeas(roundReq(), deps())).toEqual({ status: "saved", count: 2 });
    expect(zinc.count("offers")).toBe(10);
    expect(store.saved.map((i) => i.listItemId)).toEqual(["item-11", "item-12"]);
    expect(reuse()).toMatchObject([{ hits: 2, looked_up: 10 }]);
    // Past the max a gift with no kept quote isn't started, so it logs nothing.
    expect(events().filter((e) => e.event === "ideas.list_gift" && e.outcome === "stopped")).toEqual([]);
  });

  it("the table being down never fails a run: gifts are looked up as before", async () => {
    store.in = inputs({ facts: [], round: ROUND, listGifts: listWorld(2, zinc) });
    store.quotesFail = new Set(["read", "save", "photo"]);
    expect(await runIdeas(roundReq(), deps())).toEqual({ status: "saved", count: 2 });
    expect(zinc.count("offers")).toBe(2);
    expect(event("ideas.list_quote_read_failed")).toMatchObject({ run_id: "run-1" });
    expect(events().filter((e) => e.event === "ideas.list_quote_save_failed")).toHaveLength(4);
    expect(lines().join("\n")).not.toContain("amazon.com");
  });

  it("a gift with no offer is reused; a Zinc failure is not", async () => {
    store.in = inputs({ facts: [], round: ROUND, listGifts: listWorld(3, zinc) });
    zinc.offers.set(asinOf(1), []);
    zinc.offers.set(asinOf(2), 503);
    await runIdeas(roundReq(), deps());
    again();
    t += HOUR;
    await runIdeas(roundReq(), deps());
    expect(zinc.calls.filter((c) => c.kind === "offers").map((c) => c.target)).toEqual([asinOf(2)]);
    expect(events().filter((e) => e.event === "ideas.list_gift").map((e) => e.outcome).sort()).toEqual(["kept", "no_offer", "vendor_error"]);
  });

  it("a checked store's gift takes the list's price of today, and a gift that gained a price is looked up", async () => {
    const checked = gift(1, { url: "https://shop.example/thing", asin: null, listPriceCents: 1500 });
    const unpriced = gift(2, { url: "https://other.example/thing", asin: null, listPriceCents: null });
    zinc.orderable.add(checked.url);
    zinc.orderable.add(unpriced.url);
    store.in = inputs({ facts: [], round: ROUND, listGifts: [checked, unpriced] });
    await runIdeas(roundReq(), deps());
    expect(zinc.count("check")).toBe(1);
    expect(store.saved.map((i) => i.priceCents)).toEqual([1500]);

    again();
    t += HOUR;
    store.in = inputs({ facts: [], round: ROUND, listGifts: [{ ...checked, listPriceCents: 1800 }, { ...unpriced, listPriceCents: 1200 }] });
    expect(await runIdeas(roundReq(), deps())).toEqual({ status: "saved", count: 2 });
    expect(zinc.calls.map((c) => c.target)).toEqual([unpriced.url]);
    expect(store.saved.map((i) => i.priceCents)).toEqual([1800, 1200]);
  });

  it("a reused quote is still judged by this run: a gift since given is left out", async () => {
    store.in = inputs({ facts: [], round: ROUND, listGifts: listWorld(2, zinc) });
    await runIdeas(roundReq(), deps());
    again();
    t += HOUR;
    store.in = inputs({ facts: [], round: ROUND, listGifts: listWorld(2, zinc), excluded: [asinOf(1)] });
    zinc.calls = [];
    expect(await runIdeas(roundReq(), deps())).toEqual({ status: "saved", count: 1 });
    expect(zinc.calls).toEqual([]);
    expect(store.saved.map((i) => i.listItemId)).toEqual(["item-2"]);
  });

  it("what is kept is product data under a hashed key: no link, list price or name", async () => {
    const checked = gift(1, { url: "https://shop.example/thing?ref=someone", asin: null, listPriceCents: 1500 });
    zinc.orderable.add(checked.url);
    store.in = inputs({ facts: [], round: ROUND, listGifts: [checked, ...listWorld(2, zinc).slice(1)] });
    await runIdeas(roundReq(), deps());
    expect(store.quotes.size).toBe(2);
    expect([...store.quotes.keys()].every((k) => /^[0-9a-f]{64}$/.test(k))).toBe(true);
    const kept = JSON.stringify([...store.quotes.values()]);
    for (const text of ["shop.example", "someone", "List gift", "1500"]) expect(kept).not.toContain(text);
  });
});

describe("runIdeas: an unreadable rank reply is tried once more", () => {
  const prose = `Picks for him: ${"the vise fits best. ".repeat(30)}`;
  /** Answers each rank call with `reply(n)` (n from 1), or as usual when it returns null. */
  function ranks(reply: (n: number) => Response | null) {
    const usual = gateway.fetch;
    gateway.fetch = (async (url: string, init?: RequestInit) => {
      const isRank = !url.endsWith("/v1/models") && !JSON.parse(String(init?.body)).tools;
      if (!isRank) return usual(url, init);
      const own = reply(gateway.rankCount + 1);
      const res = await usual(url, init); // counts the call
      return own ?? res;
    }) as typeof fetch;
  }
  /** The first `n` rank calls get a paid reply in prose, not JSON, that the model ended with `stopReason`. */
  const unreadableRanks = (n: number, outputTokens = 100, stopReason = "end_turn") =>
    ranks((i) =>
      i <= n ? json({ content: [{ type: "text", text: prose }], stop_reason: stopReason, usage: { input_tokens: 0, output_tokens: outputTokens } }) : null,
    );
  const unreadable = () => events().filter((e) => e.event === "ideas.rank_unreadable");
  const ai = () => costs.find((c) => c.kind === "ai_ideas");

  it("a malformed rank reply then a good one saves the ideas, and the run isn't failed", async () => {
    world([2000, 2000, 2000], { zinc, gateway });
    unreadableRanks(1);
    expect(await runIdeas(req(), deps())).toEqual({ status: "saved", count: 3 });
    expect(gateway.rankCount).toBe(2);
    expect(store.saved).toHaveLength(3);
    expect(event("ideas.run")).toMatchObject({ outcome: "saved", stage: "ranked" });
    expect(event("ideas.run")).not.toHaveProperty("error");
    // 14¢ brainstorm, the unreadable rank's 1¢, then the good rank's 2.5¢: both replies are paid for.
    expect(ai()).toMatchObject({ cents: expect.closeTo(17.5, 6), estimated: false });
  });

  it("two malformed rank replies fail the run as before, both paid for once", async () => {
    world([2000, 2000, 2000], { zinc, gateway });
    unreadableRanks(2);
    expect(await runIdeas(req(), deps())).toEqual({ status: "failed" });
    expect(gateway.rankCount).toBe(2);
    expect(store.saved).toEqual([]);
    expect(event("ideas.run")).toMatchObject({ outcome: "failed", error: "AiError", error_kind: "malformed", stage: "resolved" });
    expect(ai()).toMatchObject({ cents: expect.closeTo(16, 6), estimated: false });
    expect(store.finished).toEqual([{ outcome: "failed", cost: 22 }]);
    expect(unreadable().map((e) => e.attempt)).toEqual([1, 2]);
  });

  it("no second rank when the first one's cost leaves no room for another under the cap", async () => {
    world([2000, 2000, 2000], { zinc, gateway });
    // 14¢ brainstorm + 6¢ of lookups + a rank's ~61¢ worst case fits under 90¢; after a 15¢ unreadable reply it doesn't.
    store.s = settings({ runMaxCents: 90 });
    unreadableRanks(1, 1500);
    expect(await runIdeas(req(), deps())).toEqual({ status: "failed" });
    expect(gateway.rankCount).toBe(1);
    expect(store.finished).toEqual([{ outcome: "failed", cost: 35 }]);
    expect(unreadable()).toHaveLength(1);
  });

  it("no second rank when a full AI timeout would no longer leave the photos their time", async () => {
    world([2000, 2000, 2000], { zinc, gateway });
    // The run must be done 241 s after it starts and rank by 166 s (one AI and one Zinc timeout before).
    ranks(() => {
      t += 175_000;
      return json({ content: [{ type: "text", text: prose }], stop_reason: "end_turn", usage: { input_tokens: 0, output_tokens: 100 } });
    });
    expect(await runIdeas(req(), deps())).toEqual({ status: "failed" });
    expect(gateway.rankCount).toBe(1);
  });

  it("no second rank once the run's deadline has passed", async () => {
    world([2000, 2000, 2000], { zinc, gateway });
    const controller = new AbortController();
    ranks(() => {
      controller.abort();
      return json({ content: [{ type: "text", text: prose }], usage: { input_tokens: 0, output_tokens: 100 } });
    });
    expect(await runIdeas(req({ signal: controller.signal }), deps())).toEqual({ status: "deadline" });
    expect(gateway.rankCount).toBe(1);
  });

  it.each([
    ["out of credit", () => json({ error: { type: "insufficient_funds" } }, 402)],
    ["unavailable", () => json({}, 503)],
    ["a reply that couldn't be priced", () => json({ content: [{ type: "text", text: "{}" }] })],
  ])("a rank that's %s isn't tried again", async (_why, reply) => {
    world([2000, 2000, 2000], { zinc, gateway });
    ranks(reply);
    await runIdeas(req(), deps());
    expect(gateway.rankCount).toBe(1);
    expect(unreadable()).toEqual([]);
  });

  it("a reply cut off at max_tokens isn't tried again: it would be cut off again", async () => {
    world([2000, 2000, 2000], { zinc, gateway });
    unreadableRanks(1, 100, "max_tokens");
    expect(await runIdeas(req(), deps())).toEqual({ status: "failed" });
    expect(gateway.rankCount).toBe(1);
    expect(event("ideas.run")).toMatchObject({ outcome: "failed", error: "AiError", error_kind: "malformed" });
    expect(unreadable()).toEqual([expect.objectContaining({ attempt: 1, stop_reason: "max_tokens" })]);
  });

  it("logs why the reply was unreadable: the stop reason, its length and what was wrong, with the run's ids", async () => {
    world([2000, 2000, 2000], { zinc, gateway });
    unreadableRanks(1);
    await runIdeas(req(), deps());
    expect(unreadable()).toEqual([
      expect.objectContaining({
        run_id: "run-1",
        user_id: "user-1",
        person_id: "person-1",
        attempt: 1,
        stop_reason: "end_turn",
        length: prose.length,
        kind: "no_json",
      }),
    ]);
    expect(unreadable()[0]).not.toHaveProperty("head");
    // Tokens and numbers only: nothing from the reply or the prompt (E6).
    expect(lines().join("\n")).not.toContain("the vise fits best");
    expect(lines().join("\n")).not.toContain("Buying for their");
  });
});

describe("runIdeas: photos from the store page before Zinc's paid details (T125)", () => {
  /** Candidates 1..n: hits with no photo, so the run must find one; Zinc's details has one. */
  const noHitPhoto = (n: number) => {
    for (let i = 1; i <= n; i++) {
      zinc.search.set(`Acme thing ${i}`, [{ product_id: `P${i}`, title: `Acme thing ${i}`, price: 2000, image: null }]);
      zinc.details.set(`P${i}`, { status: "completed", product_id: `P${i}`, main_image: `https://img.test/details-P${i}.jpg` });
    }
  };
  const lookupCents = () => costs.find((c) => c.kind === "lookup_ideas")?.cents;

  it("the search hit's photo is used as it is: no page read and no details call", async () => {
    world([2000], { zinc, gateway });
    expect(await runIdeas(req(), deps())).toEqual({ status: "saved", count: 1 });
    expect(store.saved[0].imageUrl).toBe("https://img.test/P1.jpg");
    expect(pageReads).toEqual([]);
    expect(zinc.count("details")).toBe(0);
    expect(event("ideas.run")).toMatchObject({ photos_from_page: 0, photos_from_zinc: 0 });
  });

  it("without one, the product's store page is read free, and Zinc isn't paid for a photo", async () => {
    world([2000], { zinc, gateway });
    noHitPhoto(1);
    pages.set("https://www.amazon.com/dp/P1", "https://m.media-amazon.test/P1.jpg");
    expect(await runIdeas(req(), deps())).toEqual({ status: "saved", count: 1 });
    expect(store.saved[0].imageUrl).toBe("https://m.media-amazon.test/P1.jpg");
    expect(pageReads).toEqual([{ url: "https://www.amazon.com/dp/P1", timeoutMs: 5000, maxBytes: 5_000_000 }]);
    expect(zinc.count("details")).toBe(0);
    // Search and offers only.
    expect(lookupCents()).toBe(2);
    expect(event("ideas.run")).toMatchObject({ photos_from_page: 1, photos_from_zinc: 0 });
  });

  it.each([
    ["has no photo", null],
    ["has only a plain http photo (T83)", "http://img.test/P1.jpg"],
    ["can't be read", new Error("blocked")],
  ])("when the page %s, Zinc's details are paid for last", async (_, page) => {
    world([2000], { zinc, gateway });
    noHitPhoto(1);
    if (page !== null) pages.set("https://www.amazon.com/dp/P1", page);
    expect(await runIdeas(req(), deps())).toEqual({ status: "saved", count: 1 });
    expect(store.saved[0].imageUrl).toBe("https://img.test/details-P1.jpg");
    expect(pageReads).toHaveLength(1);
    expect(zinc.count("details")).toBe(1);
    expect(lookupCents()).toBe(3);
    expect(event("ideas.run")).toMatchObject({ photos_from_page: 0, photos_from_zinc: 1 });
  });

  it("each idea takes its own path, and the counts add up", async () => {
    world([2000, 2000, 2000], { zinc, gateway });
    noHitPhoto(2);
    pages.set("https://www.amazon.com/dp/P1", "https://img.test/page-P1.jpg");
    expect(await runIdeas(req(), deps())).toEqual({ status: "saved", count: 3 });
    const byProduct = Object.fromEntries(store.saved.map((i) => [i.retailerProductId, i.imageUrl]));
    expect(byProduct).toEqual({ P1: "https://img.test/page-P1.jpg", P2: "https://img.test/details-P2.jpg", P3: "https://img.test/P3.jpg" });
    expect(zinc.calls.filter((c) => c.kind === "details").map((c) => c.target)).toEqual(["P2"]);
    expect(event("ideas.run")).toMatchObject({ photos_from_page: 1, photos_from_zinc: 1 });
  });

  it("a Walmart find's page is read at its built link before Walmart's details", async () => {
    store.s = settings({ walmartFallback: true });
    world([2000], { zinc, gateway });
    zinc.search.set("Acme thing 1", [{ product_id: "P9", title: "Other maker thing 1", price: 2000 }]);
    zinc.walmartSearch.set("Acme thing 1", [{ product_id: "995428652", title: "Acme Thing 1", price: 1900, image: null }]);
    zinc.offers.set("995428652", [rawOffer({ price: 1900 })]);
    pages.set("https://www.walmart.com/ip/995428652", "https://i5.walmartimages.test/seo/thing.png");
    expect(await runIdeas(req(), deps())).toEqual({ status: "saved", count: 1 });
    expect(store.saved[0]).toMatchObject({ retailer: "walmart", imageUrl: "https://i5.walmartimages.test/seo/thing.png" });
    expect(zinc.count("details")).toBe(0);
  });

  it("a list gift with no photo of its own reads its link's page too, and the kept quote keeps that photo", async () => {
    store.s = settings({ listQuoteReuseHours: 24 });
    store.in = inputs({ facts: [], round: ROUND, listGifts: listWorld(1, zinc) });
    pages.set(gift(1).url, "https://img.test/page-L1.jpg");
    expect(await runIdeas(roundReq(), deps())).toEqual({ status: "saved", count: 1 });
    expect(store.saved[0]).toMatchObject({ listItemId: "item-1", imageUrl: "https://img.test/page-L1.jpg" });
    expect(zinc.calls.map((c) => c.kind)).toEqual(["offers"]);
    expect([...store.quotes.values()][0].quote).toMatchObject({ kind: "offer", imageUrl: "https://img.test/page-L1.jpg" });
  });

  it("idea_page_photo_timeout_ms 0 turns the page read off: Zinc's details, as before", async () => {
    store.s = settings({ pagePhotoTimeoutMs: 0 });
    world([2000], { zinc, gateway });
    noHitPhoto(1);
    pages.set("https://www.amazon.com/dp/P1", "https://img.test/page-P1.jpg");
    expect(await runIdeas(req(), deps())).toEqual({ status: "saved", count: 1 });
    expect(pageReads).toEqual([]);
    expect(store.saved[0].imageUrl).toBe("https://img.test/details-P1.jpg");
  });

  it("the page read never gets more than the photos' one Zinc timeout", async () => {
    store.s = settings({ pagePhotoTimeoutMs: 60_000 });
    world([2000], { zinc, gateway });
    noHitPhoto(1);
    await runIdeas(req(), deps());
    expect(pageReads[0].timeoutMs).toBe(15000);
  });

  it("a page read that uses up the photos' window leaves no time for Zinc: no photo, nothing paid, the idea kept", async () => {
    world([2000], { zinc, gateway });
    noHitPhoto(1);
    // The slow page takes the whole window (one idea_zinc_timeout_ms), as a hung store would.
    pageWait = () => {
      t += 15000;
    };
    expect(await runIdeas(req(), deps())).toEqual({ status: "saved", count: 1 });
    expect(store.saved[0].imageUrl).toBeNull();
    expect(zinc.count("details")).toBe(0);
    expect(lookupCents()).toBe(2);
    expect(event("ideas.run")).toMatchObject({ photos_from_page: 0, photos_from_zinc: 0 });
  });

  it("a page read that takes part of the window leaves Zinc the rest", async () => {
    world([2000], { zinc, gateway });
    noHitPhoto(1);
    pageWait = () => {
      t += 14000;
    };
    expect(await runIdeas(req(), deps())).toEqual({ status: "saved", count: 1 });
    expect(store.saved[0].imageUrl).toBe("https://img.test/details-P1.jpg");
  });

  it("a page read that never answers is given up at its timeout, on the real clock, and Zinc gets the photo", async () => {
    store.s = settings({ pagePhotoTimeoutMs: 30 });
    world([2000], { zinc, gateway });
    noHitPhoto(1);
    pages.set("https://www.amazon.com/dp/P1", "hang");
    expect(await runIdeas(req(), deps())).toEqual({ status: "saved", count: 1 });
    expect(store.saved[0].imageUrl).toBe("https://img.test/details-P1.jpg");
    expect(event("ideas.page_photo")).toEqual(expect.objectContaining({ run_id: "run-1", store: "amazon", outcome: "timeout" }));
  });

  it("a list gift's page is read at the link built from the id Zinc priced, never the list's own link", async () => {
    const odd = gift(1, { url: `https://www.amazon.com/Some-Title/dp/${asinOf(1)}?tag=someone-20` });
    zinc.offers.set(asinOf(1), [rawOffer({ price: 2000 })]);
    store.in = inputs({ facts: [], round: ROUND, listGifts: [odd] });
    pages.set(`https://www.amazon.com/dp/${asinOf(1)}`, "https://img.test/page-L1.jpg");
    expect(await runIdeas(roundReq(), deps())).toEqual({ status: "saved", count: 1 });
    expect(pageReads.map((r) => r.url)).toEqual([`https://www.amazon.com/dp/${asinOf(1)}`]);
    expect(store.saved[0].imageUrl).toBe("https://img.test/page-L1.jpg");
  });

  it("logs one ideas.page_photo per read: the store and a fixed outcome, never the link", async () => {
    world([2000, 2000], { zinc, gateway });
    noHitPhoto(2);
    pages.set("https://www.amazon.com/dp/P1", "https://img.test/page-P1.jpg");
    await runIdeas(req(), deps());
    const reads = events().filter((e) => e.event === "ideas.page_photo");
    expect(reads.map((e) => e.outcome).sort()).toEqual(["found", "not_product"]);
    expect(JSON.stringify(reads)).not.toContain("amazon.com");
  });
});
