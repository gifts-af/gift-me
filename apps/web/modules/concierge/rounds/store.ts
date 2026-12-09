import "server-only";
import type {
  AttentionReason,
  CalendarDate,
  Database,
  OccasionKind,
  OccasionRule,
  RoundStatus,
  ScheduleSettings,
  StepKey,
  TrackedPackage,
} from "@gifts-af/core";
import type { SupabaseClient } from "@supabase/supabase-js";
import { isShippableAddress, packagesFromZinc } from "@gifts-af/core";
import { logEvent } from "@/lib/log";
import { restoredFrom, type Restored } from "@/lib/restored-ideas";
import { createAdminClient } from "@/lib/supabase/admin";
import { hasPaidFeatures } from "../paid-features";
import { listGiftCandidates } from "../ideas/store";
import { getOpenQuestions } from "../profile/profile";
import { LeaseLost } from "./lease-lost";

// Everything the round engine needs from the database (ALL-28). The interface
// keeps engine.ts testable with an in-memory store; the Supabase version below
// is thin glue on the server-only admin client (T26: the server writes rounds).
// Claims, leases and send records live in SQL (migration 20261105100000).

/** An enabled occasion of a live person, with its budget resolved. */
export type Candidate = {
  userId: string;
  personId: string;
  occasionId: string;
  rule: OccasionRule;
  budgetCents: number | null;
};

export type NewRoundRow = {
  userId: string;
  personId: string;
  occasionId: string;
  occasionYear: number;
  occasionDate: CalendarDate;
  shipByDeadline: CalendarDate;
  budgetCents: number | null;
  late: boolean;
  nextActionAt: Date;
};

/** A round leased to this run until `lockedUntil`, which is also the lease token for `finish`. */
export type ClaimedRound = {
  id: string;
  userId: string;
  personId: string;
  status: RoundStatus;
  shipByDeadline: CalendarDate;
  headsUpOn: CalendarDate | null;
  late: boolean;
  attempts: number;
  lockedUntil: Date;
  /** The money-path fields reconcile_round keeps (ALL-32); null and 0 off the money path. */
  attentionReason: AttentionReason | null;
  holdCount: number;
};

/** The round fields a round email reads: no lease, so the morning job can build one from a round it doesn't hold (T129). */
export type EmailRound = Pick<ClaimedRound, "id" | "userId" | "status" | "shipByDeadline" | "late" | "attentionReason">;

/** A round that's due now, read without claiming it (ALL-125): what the tick hands out. */
export type DueRound = {
  id: string;
  userId: string;
  status: RoundStatus;
  attentionReason: AttentionReason | null;
  shipByDeadline: CalendarDate;
};

/** One of the round's orders, for the hold and failure emails (ALL-32). */
export type RoundOrder = {
  id: string;
  /** The gift it buys; a reapproved or re-held order has the same one (counts gifts tried). */
  ideaId: string;
  title: string;
  /** Where it ships, city only (never the full address); null when unknown. */
  shipCity: string | null;
  status: string;
  /** Zinc took it and gave it an id; false while a placing order's send is unanswered. */
  sent: boolean;
  holdReason: string | null;
  failureType: string | null;
  /** Why the store failed it, when we know (orders.failure_code), e.g. the phone it refused. */
  failureCode?: string | null;
  resolved: boolean;
  /** When it failed, set once (ALL-116); null unless failed. */
  failedAt: string | null;
  /** It failed after the round closed, or was untold when it closed: emailed once as `late_fail:<id>` (failed_late). */
  failedAfterClose: boolean;
  maxPriceCents: number;
  feeCents: number;
  /** What Zinc charged, once placed; null before then or when Zinc didn't say. */
  totalCents: number | null;
  /** What Zinc refunded when the store cancelled; null otherwise or when Zinc didn't say. */
  refundCents: number | null;
  /** The retailer's name, as stored ("walmart"); null when unknown. */
  store: string | null;
  /** When it was delivered (ISO); null before then. */
  deliveredAt: string | null;
  /** How it's paid: 'connect' by card, 'zinc_wallet' from the buyer's Zinc wallet. */
  fundingMode: string;
  /** What the card was charged, gift and GiftsAF fee together, once a card order settles; null otherwise. */
  finalChargeCents: number | null;
  /** When the order last changed (ISO): for one still placing or unconfirmed, how long it has waited (T122). */
  updatedAt?: string;
};

/**
 * A gift the daily tracking news looks at (tracking_candidates): placed or shipped with its
 * occasion today or later, or a store cancel resolved at once and not yet told. Read with the
 * service role; never logged.
 */
export type TrackingCandidate = {
  userId: string;
  roundId: string;
  orderId: string;
  personName: string;
  occasionKind: OccasionKind;
  occasionDate: CalendarDate;
  title: string;
  status: string;
  estDeliveryDate: CalendarDate | null;
  placedAt: string | null;
  handlingDaysMax: number | null;
  deliveryDaysMax: number | null;
  /** What Zinc refunded for a store cancel; null when it didn't say (or for any other gift). */
  refundCents: number | null;
  /** A store-cancelled card order: the whole charge, refunded to the card; null when unknown. Undefined for others. */
  card?: { chargeCents: number | null };
  failureType: string | null;
  resolved: boolean;
  /** The retailer's name, as stored ("walmart"), read only for store cancels; null otherwise or when unknown. */
  store: string | null;
  /** The round ended because the occasion's date changed; read only for store cancels. */
  dateChanged: boolean;
  /** The round's keys for this order (`late:<id>`, `ontime:<id>`, ...). */
  sentSteps: Set<StepKey>;
  /** The packages (whitelisted fields), read only for a shipped gift whose shipped email isn't recorded; undefined otherwise. */
  packages?: TrackedPackage[];
};

/** What the round's emails say. Read with the service role; never logged. */
export type RoundContext = {
  userId: string;
  personId: string;
  personName: string;
  occasionKind: OccasionKind;
  occasionDate: CalendarDate;
  shipByDeadline: CalendarDate;
  /**
   * The heads-up says the address is asked for at the pick (T115): a generating round whose person
   * has no usable address of their own or shared by a list owner. False for any other round, and
   * when the shared address couldn't be read, so a failed read leaves the line out.
   */
  askAddress: boolean;
  /** A list owner shares a usable address for this person; false when it isn't read. */
  hasSharedAddress: boolean;
  /** Guided questions open for the person (ALL-26); the emails link them when above 0. */
  openQuestions: number;
  /** Proposed ideas, best first; `overBudget`: above the budget but within the allowance. */
  ideas: {
    id: string;
    title: string;
    totalCents: number;
    overBudget: boolean;
    /** The slowest-case arrival date (YYYY-MM-DD); null when unknown. */
    arriveBy: string | null;
    /** Why it was picked; a list gift says "On their list". Null when none. */
    reason: string | null;
    /** The retailer's name; null when unknown. */
    store: string | null;
    /** A gift from the person's own list, not an AI idea. */
    fromList: boolean;
  }[];
  /**
   * The ideas came back after "None of these" (restore_rejected_ideas), and how the search ended;
   * null when they're new. Only read while generating, for the heads-up's words.
   */
  restored: Restored | null;
  /**
   * The idea checks (ALL-27, round_idea_state): the person has an active fact, and the round may
   * start another run. Only read before ideas are found (scheduled, needs_address, generating);
   * true otherwise, so a failed read can't hold up the money path.
   */
  hasFacts: boolean;
  /**
   * The person's list has a gift a run can offer (ALL-29 AC-28): listGiftCandidates, the read the
   * run uses (S6). Read with hasFacts; false when not read, where hasFacts is true.
   */
  hasListGifts: boolean;
  ideaRunsLeft: boolean;
  /** Every run is used, the extra one included: no new fact can earn another. False when not read. */
  ideaRunsSpent: boolean;
  /** An idea run that counts has started for the round; false when not read. */
  ranIdeas: boolean;
  /** A run started after the `no_ideas` email went (round-plan, ranSinceNoIdeas). */
  ranSinceNoIdeas: boolean;
  /**
   * The round's latest idea run ended `no_credit`: it waited on our AI credit, not on the buyer,
   * so a skip at its deadline is emailed even if nothing else was (customers always informed).
   * False when not read.
   */
  waitingOnCredit: boolean;
  /** The round's user has paid features (round_idea_state); true when not read. */
  paid: boolean;
  /** idea_engine_enabled is 1; true when not read. */
  ideaEngineOn: boolean;
  /** The round's orders, oldest first, with their idea's title (ALL-32). */
  orders: RoundOrder[];
  /** A card is saved now; read only when a card gift ended card_needed (its email says what to do), false otherwise. */
  hasCard: boolean;
  /**
   * Gift ideas and reminders are off for want of a card: none saved and no paid features (the
   * admin flag keeps them on). Read with hasCard, false otherwise.
   */
  ideasPaused: boolean;
  /** The person was removed (soft-deleted): emails don't link their page (ALL-116). */
  personRemoved: boolean;
  /** The round closed before its ship-by day (the cancel link, the occasion off, the person removed). */
  closedEarly: boolean;
  /** The round ended because the occasion's date changed. */
  dateChanged: boolean;
};

/** What the reaction email says. Read with the service role; never logged. */
export type ReactionAsk = {
  personName: string;
  occasionKind: OccasionKind;
  occasionDate: CalendarDate;
  /** In the order they were bought, like the answer page. */
  gifts: { orderId: string; title: string }[];
};

export type RoundFinish = {
  status: RoundStatus;
  nextActionAt: Date | null;
  /** Left as it was when omitted. */
  headsUpOn?: CalendarDate;
};

/** Address columns, as `people` and `shared_address_for_person` both name them. */
type AddressColumns = {
  recipient_first_name?: string | null;
  recipient_last_name?: string | null;
  address_line1?: string | null;
  address_line2?: string | null;
  city?: string | null;
  state?: string | null;
  zip?: string | null;
  country?: string | null;
};

export interface RoundStore {
  setting(key: string): Promise<number>;
  /** The seven design §4.1 timings. */
  scheduleSettings(): Promise<ScheduleSettings>;
  candidates(today: CalendarDate): Promise<Candidate[]>;
  /** On conflict (person, occasion, year) does nothing; true if a row was inserted. */
  insertRound(r: NewRoundRow): Promise<boolean>;
  claimDue(now: Date): Promise<ClaimedRound[]>;
  /** due_rounds: the rounds claimDue would take, in its order, without claiming (no lease, no attempt). */
  dueRounds(now: Date): Promise<DueRound[]>;
  /** claim_due_money_rounds: only the due rounds that need attention (a hold or a failure). */
  claimDueMoney(now: Date): Promise<ClaimedRound[]>;
  /** null when the round isn't due, is finished, or another run holds it. */
  claim(roundId: string, now: Date): Promise<ClaimedRound | null>;
  /** The fields a round email reads, without a lease (the morning email, T129); null when the round is gone. */
  emailRound(roundId: string): Promise<EmailRound | null>;
  /**
   * claim_round_now: claims an awaiting_approval or needs_attention round whatever its
   * next_action_at (null when another run holds it). For telling the buyer at once after
   * placing: reconcile_round makes the round due at the database's now(), which is later
   * than the caller's `now`, so `claim` would say "not due yet".
   */
  claimNow(roundId: string, now: Date): Promise<ClaimedRound | null>;
  /** Writes the result and releases the lease; false if the lease was lost. */
  finish(roundId: string, lock: Date, next: RoundFinish): Promise<boolean>;
  /**
   * restore_rejected_ideas: puts the round's latest rejected set back on offer, when the last
   * search brought nothing and no other can run. How many, and how that search ended (idea_runs.outcome);
   * 0 and null when nothing came back. The function is only called while restore_rejected_ideas_enabled
   * is 1 and the round has rejected ideas. Throws LeaseLost when the lease is lost.
   */
  restoreRejected(roundId: string, lock: Date, now: Date): Promise<{ count: number; outcome: string | null }>;
  /** Whether this lease still holds the round. */
  holdsLease(roundId: string, lock: Date): Promise<boolean>;
  /** The round ended because its occasion's date changed (skipped, with no year). */
  endedByMove(roundId: string): Promise<boolean>;
  /** The too-late email (no_ideas_late) really went: a no-ideas email sent after that key was recorded. */
  lateEmailSent(roundId: string): Promise<boolean>;
  sentSteps(roundId: string): Promise<Set<StepKey>>;
  /** false = already recorded, so the email must not go out again. */
  recordSend(roundId: string, userId: string, step: StepKey): Promise<boolean>;
  forgetSend(roundId: string, step: StepKey): Promise<void>;
  /**
   * ALL-219: records every key not yet recorded, in one statement, and returns those it recorded.
   * Two runs claiming overlapping keys at once split them, never share one, so each gift is in
   * exactly one email.
   */
  claimSends(roundId: string, userId: string, steps: StepKey[]): Promise<StepKey[]>;
  /** Gives keys back in one statement (a refused email). */
  forgetSends(roundId: string, steps: StepKey[]): Promise<void>;
  /**
   * claim_failure_notices (ALL-116): under the round's lock, records `fail:<id>` for each
   * failure the buyer hasn't been told about and returns their ids, in the order they failed.
   * Nothing once the round has closed.
   */
  claimFailureNotices(roundId: string): Promise<string[]>;
  /** release_failure_notices: the email was refused, so those keys go back (to the late email if it closed meanwhile). */
  releaseFailureNotices(roundId: string, orderIds: string[]): Promise<void>;
  /** Rounds with a rejected shared address still to deal with (ALL-112). */
  roundsWithRejectedAddresses(): Promise<string[]>;
  /** Who to ask to check their address: only while the rejected address is still what they share. */
  sharedAddressOwnerToTell(roundId: string): Promise<string | null>;
  /** Removes what's left of the round's rejected addresses (T42, decision 43). */
  clearRejectedAddresses(roundId: string): Promise<void>;
  roundContext(roundId: string): Promise<RoundContext>;

  // ─── The money path (ALL-32): reconcile_round owns these rounds' status, never finish. ───
  /** The round's fields as they are now, keeping the lease. */
  refresh(round: ClaimedRound): Promise<ClaimedRound>;
  reconcile(roundId: string): Promise<RoundStatus | null>;
  /** Gives the lease back; false if it was lost. */
  release(roundId: string, lock: Date): Promise<boolean>;
  /** The deadline: held orders cancelled, failures resolved; returns the status it settles on. */
  cancelHeld(roundId: string): Promise<RoundStatus | null>;
  /** After a hold email: the reason it told (reconcile rule 4). */
  markHoldEmailed(roundId: string, reason: AttentionReason): Promise<void>;
  /**
   * Rounds still open or ordered with a placed order whose `ordered:<id>` email isn't recorded,
   * and rounds (any status) with an order that failed after the round closed whose
   * `late_fail:<id>` email isn't recorded.
   */
  roundsMissingOrderedEmail(): Promise<string[]>;
  /** The gifts the daily tracking news looks at on `today` (ALL-33). */
  trackingCandidates(today: CalendarDate): Promise<TrackingCandidate[]>;
  /**
   * untold_shipped_orders: every order still shipped whose `shipped:<id>` email isn't recorded,
   * whatever its occasion date, with its packages, by round (T121, T122: the morning tick tells them).
   */
  shippedUntold(): Promise<TrackingCandidate[]>;
  /** Delivered rounds whose `delivered` email isn't recorded (ALL-33): the tick tells them again. */
  deliveredRoundsUntold(): Promise<{ roundId: string; userId: string }[]>;

  // ─── How the gifts went over. Switched off, the first two find nothing. ───
  /** close_reacted_rounds: how many rounds it made complete. */
  closeReactedRounds(today: CalendarDate): Promise<number>;
  /** reactions_due: the rounds to ask about today, once each. */
  reactionsDue(today: CalendarDate): Promise<{ roundId: string; userId: string }[]>;
  /** The round's delivered gifts without an answer; null when it's no longer delivered, or the person was removed. */
  reactionGifts(roundId: string): Promise<ReactionAsk | null>;
}

const SCHEDULE_KEYS: Record<keyof ScheduleSettings, string> = {
  planningDeliveryDays: "planning_delivery_days",
  safetyBufferDays: "safety_buffer_days",
  roundLeadDays: "round_lead_days",
  reminder1AfterHeadsUpDays: "reminder_1_after_heads_up_days",
  reminder2BeforeDeadlineDays: "reminder_2_before_deadline_days",
  finalNoticeBeforeDeadlineDays: "final_notice_before_deadline_days",
  fastestDaysToArrive: "fastest_days_to_arrive",
  holdReminderDays: "hold_reminder_days",
  holdFinalDays: "hold_final_days",
};

type RoundDbRow = {
  id: string | null;
  user_id: string;
  person_id: string;
  status: RoundStatus;
  ship_by_deadline: string;
  heads_up_on: string | null;
  late: boolean;
  attempts: number;
  locked_until: string | null;
  attention_reason?: string | null;
  hold_count?: number | null;
};

// claim_round returns NULL as a row of nulls through PostgREST: no id means not claimed.
function toClaimed(r: RoundDbRow | null): ClaimedRound | null {
  if (!r?.id || !r.locked_until) return null;
  return {
    id: r.id,
    userId: r.user_id,
    personId: r.person_id,
    status: r.status,
    shipByDeadline: r.ship_by_deadline,
    headsUpOn: r.heads_up_on,
    late: r.late,
    attempts: r.attempts,
    // Postgres returns the lease with millisecond precision (it is now + whole
    // minutes, and now came from a JS Date), so this Date round-trips exactly.
    lockedUntil: new Date(r.locked_until),
    attentionReason: (r.attention_reason ?? null) as AttentionReason | null,
    holdCount: r.hold_count ?? 0,
  };
}

function toRule(kind: string, month: number | null, day: number | null): OccasionRule {
  if (kind === "birthday" || kind === "anniversary") {
    if (month === null || day === null) throw new Error(`A ${kind} occasion has no date`);
    return { kind, month, day };
  }
  return { kind: kind as Exclude<OccasionKind, "birthday" | "anniversary"> };
}

function fail(what: string, error: { message: string }): never {
  throw new Error(`${what}: ${error.message}`);
}


/**
 * Whether these ideas on offer came back after "None of these", and how the search that brought
 * them back ended. An idea on offer with a rejection of its own can only have come back, except one
 * noted as already theirs (`owned`), which stays on offer and never comes back once rejected. It
 * would break if anything else put a rejected idea back on offer, or wrote a rejection that isn't
 * `owned` for an idea that stays on offer.
 */
export async function readRestored(db: SupabaseClient<Database>, roundId: string, ideaIds: string[]): Promise<Restored | null> {
  if (ideaIds.length === 0) return null;
  const concierge = db.schema("concierge");
  const rejected = await concierge.from("rejections").select("id").eq("round_id", roundId).eq("owned", false).in("idea_id", ideaIds).limit(1);
  if (rejected.error) fail("Reading the round's rejections failed", rejected.error);
  if (rejected.data.length === 0) return null;
  const last = await concierge
    .from("idea_runs")
    .select("outcome")
    .eq("round_id", roundId)
    .or("outcome.is.null,outcome.neq.no_credit")
    .order("started_at", { ascending: false })
    .order("id", { ascending: false })
    .limit(1);
  if (last.error) fail("Reading the round's last idea run failed", last.error);
  return restoredFrom(last.data[0]?.outcome);
}

/** The service-role client; tests pass one for the local database (E3). */
type CandidateRow = Database["concierge"]["Functions"]["tracking_candidates"]["Returns"][number];

export function createSupabaseRoundStore(db: SupabaseClient<Database> = createAdminClient()): RoundStore {
  const concierge = db.schema("concierge");

  async function setting(key: string): Promise<number> {
    const { data, error } = await concierge.rpc("setting_int", { p_key: key });
    if (error) fail(`Reading setting ${key} failed`, error);
    if (typeof data !== "number") throw new Error(`Setting ${key} is missing.`);
    return data;
  }

  async function readIdeaState(
    roundId: string,
    personId: string,
  ): Promise<Pick<RoundContext, "hasFacts" | "hasListGifts" | "ideaRunsLeft" | "ideaRunsSpent" | "ranIdeas" | "ranSinceNoIdeas" | "waitingOnCredit" | "paid" | "ideaEngineOn">> {
    const [state, told, lastRun, latest, engineOn, listGifts, runsMax] = await Promise.all([
      concierge.rpc("round_idea_state", { p_round_id: roundId }),
      concierge.from("round_sends").select("created_at").eq("round_id", roundId).eq("step", "no_ideas").maybeSingle(),
      // A no_credit run bought nothing, so it isn't the run after a no_ideas email (T68).
      concierge
        .from("idea_runs")
        .select("started_at", { count: "exact" })
        .eq("round_id", roundId)
        .or("outcome.is.null,outcome.neq.no_credit")
        .order("started_at", { ascending: false })
        .limit(1),
      concierge.from("idea_runs").select("outcome").eq("round_id", roundId).order("started_at", { ascending: false }).limit(1),
      setting("idea_engine_enabled"),
      listGiftCandidates(db, personId, roundId),
      setting("idea_round_runs_max"),
    ]);
    if (state.error) fail("Reading the round's idea state failed", state.error);
    if (told.error) fail("Reading the round's no_ideas email failed", told.error);
    if (lastRun.error) fail("Reading the round's idea runs failed", lastRun.error);
    if (latest.error) fail("Reading the round's latest idea run failed", latest.error);
    const row = state.data[0];
    if (!row) throw new Error("The round's idea state is missing");
    const started = lastRun.data[0]?.started_at;
    return {
      hasFacts: row.has_facts,
      hasListGifts: listGifts.length > 0,
      ideaRunsLeft: row.runs_left,
      // round_idea_state's limit: idea_round_runs_max and one extra.
      ideaRunsSpent: (lastRun.count ?? 0) > runsMax,
      ranIdeas: started !== undefined,
      ranSinceNoIdeas: told.data !== null && started !== undefined && Date.parse(started) > Date.parse(told.data.created_at),
      waitingOnCredit: latest.data[0]?.outcome === "no_credit",
      paid: row.paid,
      ideaEngineOn: engineOn === 1,
    };
  }

  return {
    setting,

    async scheduleSettings() {
      const keys = Object.keys(SCHEDULE_KEYS) as (keyof ScheduleSettings)[];
      const values = await Promise.all(keys.map((k) => setting(SCHEDULE_KEYS[k])));
      return Object.fromEntries(keys.map((k, i) => [k, values[i]])) as ScheduleSettings;
    },

    async candidates(today) {
      const { data, error } = await concierge.rpc("round_candidates", { p_today: today });
      if (error) fail("Loading round candidates failed", error);
      return data.map((r) => ({
        userId: r.user_id,
        personId: r.person_id,
        occasionId: r.occasion_id,
        rule: toRule(r.kind, r.month, r.day),
        budgetCents: r.budget_cents ?? null,
      }));
    },

    async insertRound(r) {
      const { data, error } = await concierge
        .from("gift_rounds")
        .upsert(
          {
            user_id: r.userId,
            person_id: r.personId,
            occasion_id: r.occasionId,
            occasion_year: r.occasionYear,
            occasion_date: r.occasionDate,
            ship_by_deadline: r.shipByDeadline,
            budget_cents: r.budgetCents,
            late: r.late,
            status: "scheduled",
            next_action_at: r.nextActionAt.toISOString(),
          },
          { onConflict: "person_id,occasion_id,occasion_year", ignoreDuplicates: true },
        )
        .select("id");
      if (error) fail("Creating the round failed", error);
      return data.length > 0;
    },

    async claimDue(now) {
      const { data, error } = await concierge.rpc("claim_due_rounds", { p_now: now.toISOString() });
      if (error) fail("Claiming due rounds failed", error);
      return data.map(toClaimed).filter((r): r is ClaimedRound => r !== null);
    },

    async dueRounds(now) {
      const { data, error } = await concierge.rpc("due_rounds", { p_now: now.toISOString() });
      if (error) fail("Reading due rounds failed", error);
      return data.map((r) => ({
        id: r.id,
        userId: r.user_id,
        status: r.status,
        attentionReason: r.attention_reason as AttentionReason | null,
        shipByDeadline: r.ship_by_deadline,
      }));
    },

    async claimDueMoney(now) {
      const { data, error } = await concierge.rpc("claim_due_money_rounds", { p_now: now.toISOString() });
      if (error) fail("Claiming due money-path rounds failed", error);
      return data.map(toClaimed).filter((r): r is ClaimedRound => r !== null);
    },

    async claim(roundId, now) {
      const { data, error } = await concierge.rpc("claim_round", {
        p_round_id: roundId,
        p_now: now.toISOString(),
      });
      if (error) fail("Claiming the round failed", error);
      return toClaimed(data as RoundDbRow | null);
    },

    async emailRound(roundId) {
      const { data, error } = await concierge
        .from("gift_rounds")
        .select("id, user_id, status, ship_by_deadline, late, attention_reason")
        .eq("id", roundId)
        .maybeSingle();
      if (error) fail("Reading the round failed", error);
      if (!data) return null;
      return {
        id: data.id,
        userId: data.user_id,
        status: data.status as RoundStatus,
        shipByDeadline: data.ship_by_deadline,
        late: data.late,
        attentionReason: (data.attention_reason ?? null) as AttentionReason | null,
      };
    },

    async claimNow(roundId, now) {
      const { data, error } = await concierge.rpc("claim_round_now", {
        p_round_id: roundId,
        p_now: now.toISOString(),
      });
      if (error) fail("Claiming the round failed", error);
      return toClaimed(data as RoundDbRow | null);
    },

    async finish(roundId, lock, next) {
      const { data, error } = await concierge.rpc("finish_round", {
        p_round_id: roundId,
        p_lock: lock.toISOString(),
        p_status: next.status,
        // The generated types say string, but both arguments take SQL null.
        p_next_action_at: (next.nextActionAt?.toISOString() ?? null) as string,
        p_heads_up_on: (next.headsUpOn ?? null) as string,
      });
      if (error) fail("Finishing the round failed", error);
      return data === true;
    },

    async restoreRejected(roundId, lock, now) {
      const rejected = await concierge.from("gift_ideas").select("id").eq("round_id", roundId).eq("status", "rejected").limit(1);
      if (rejected.error) fail("Reading the round's rejected ideas failed", rejected.error);
      if (rejected.data.length === 0 || (await setting("restore_rejected_ideas_enabled")) !== 1) return { count: 0, outcome: null };
      const { data, error } = await concierge.rpc("restore_rejected_ideas", {
        p_round_id: roundId,
        p_lock: lock.toISOString(),
        p_now: now.toISOString(),
      });
      if (error?.code === "P0001" && error.message.endsWith("lease not held")) throw new LeaseLost();
      if (error) fail("Bringing the rejected ideas back failed", error);
      const row = data[0];
      if (!row) throw new Error("Bringing the rejected ideas back returned nothing.");
      return { count: row.restored, outcome: row.outcome };
    },

    async holdsLease(roundId, lock) {
      const { data, error } = await concierge.from("gift_rounds").select("id").eq("id", roundId).eq("locked_until", lock.toISOString());
      if (error) fail("Checking the round's lease failed", error);
      return data.length > 0;
    },

    async endedByMove(roundId) {
      const { data, error } = await concierge
        .from("gift_rounds")
        .select("id")
        .eq("id", roundId)
        .eq("status", "skipped")
        .is("occasion_year", null);
      if (error) fail("Checking whether the round's date changed failed", error);
      return data.length > 0;
    },

    async lateEmailSent(roundId) {
      const key = await concierge.from("round_sends").select("created_at").eq("round_id", roundId).eq("step", "no_ideas_late").maybeSingle();
      if (key.error) fail("Reading the too-late record failed", key.error);
      if (!key.data) return false;
      // created_at, not sent_at: the engine's clock sets sent_at, and the database's sets the key's.
      const sent = await concierge
        .from("notifications")
        .select("id")
        .eq("round_id", roundId)
        .eq("kind", "no_ideas")
        .not("sent_at", "is", null)
        .gte("created_at", key.data.created_at)
        .limit(1);
      if (sent.error) fail("Reading the too-late email failed", sent.error);
      return sent.data.length > 0;
    },

    async sentSteps(roundId) {
      const { data, error } = await concierge.from("round_sends").select("step").eq("round_id", roundId);
      if (error) fail("Loading the round's sends failed", error);
      return new Set(data.map((r) => r.step as StepKey));
    },

    async recordSend(roundId, userId, step) {
      const { data, error } = await concierge
        .from("round_sends")
        .upsert(
          { round_id: roundId, user_id: userId, step },
          { onConflict: "round_id,step", ignoreDuplicates: true },
        )
        .select("step");
      if (error) fail("Recording the send failed", error);
      return data.length > 0;
    },

    async forgetSend(roundId, step) {
      const { error } = await concierge.from("round_sends").delete().eq("round_id", roundId).eq("step", step);
      if (error) fail("Forgetting the send failed", error);
    },

    async claimSends(roundId, userId, steps) {
      if (steps.length === 0) return [];
      const { data, error } = await concierge
        .from("round_sends")
        .upsert(
          steps.map((step) => ({ round_id: roundId, user_id: userId, step })),
          { onConflict: "round_id,step", ignoreDuplicates: true },
        )
        .select("step");
      if (error) fail("Recording the sends failed", error);
      const claimed = new Set(data.map((r) => r.step));
      return steps.filter((s) => claimed.has(s));
    },

    async forgetSends(roundId, steps) {
      if (steps.length === 0) return;
      const { error } = await concierge.from("round_sends").delete().eq("round_id", roundId).in("step", steps);
      if (error) fail("Forgetting the sends failed", error);
    },

    async claimFailureNotices(roundId) {
      const { data, error } = await concierge.rpc("claim_failure_notices", { p_round_id: roundId });
      if (error) fail("Claiming the failure notices failed", error);
      return (data ?? []) as string[];
    },

    async releaseFailureNotices(roundId, orderIds) {
      const { error } = await concierge.rpc("release_failure_notices", { p_round_id: roundId, p_order_ids: orderIds });
      if (error) fail("Releasing the failure notices failed", error);
    },

    async roundContext(roundId) {
      const { data: round, error } = await concierge
        .from("gift_rounds")
        .select("user_id, person_id, occasion_id, occasion_year, occasion_date, ship_by_deadline, status, attention_reason, closed_at")
        .eq("id", roundId)
        .single();
      if (error) fail("Loading the round failed", error);

      const [person, occasion, ideas, orders] = await Promise.all([
        db
          .from("people")
          .select("name, deleted_at, recipient_first_name, recipient_last_name, address_line1, address_line2, city, state, zip, country")
          .eq("id", round.person_id)
          .single(),
        concierge.from("occasions").select("kind").eq("id", round.occasion_id).single(),
        concierge
          .from("gift_ideas")
          .select("id, title, est_total_cents, over_budget, arrive_by, reason, retailer, source")
          .eq("round_id", roundId)
          .eq("status", "proposed")
          .order("rank"),
        concierge
          .from("orders")
          .select("id, idea_id, status, provider_order_id, hold_reason, failure_type, failure_code, resolved, failed_at, failed_after_close, max_price_cents, fee_cents, total_cents, refund_cents, ship_city, delivered_at, created_at, updated_at, funding_mode, final_charge_cents, gift_ideas(title, retailer)")
          .eq("round_id", roundId)
          .order("created_at")
          .order("id"),
      ]);
      if (person.error) fail("Loading the round's person failed", person.error);
      if (occasion.error) fail("Loading the round's occasion failed", occasion.error);
      if (ideas.error) fail("Loading the round's ideas failed", ideas.error);
      if (orders.error) fail("Loading the round's orders failed", orders.error);

      // A bonus in the email: failing to count them mustn't hold up a gift reminder.
      const open = await getOpenQuestions(db, round.person_id).catch((err: unknown) => {
        const error = err instanceof Error ? err.name : "unknown";
        logEvent("round_questions_failed", { round_id: roundId, person_id: round.person_id, error });
        return [];
      });

      const p = person.data;
      // A list owner's shared address decides when there is one, as it does for the order and
      // the person's page. Only the answer is kept, never the address (ALL-63, T61). It's read
      // only when it matters, so a failed read can't hold up emails that don't use it: the
      // heads-up's line about asking at the pick (T115), and a gift held for an address.
      const forHold = round.status === "needs_attention" && round.attention_reason === "address";
      const forHeadsUp = round.status === "generating";
      let shared: AddressColumns | null = null;
      // The heads-up only adds a line, so a failed read leaves the line out rather than stopping it.
      let unread = false;
      if (forHold || forHeadsUp) {
        const read = await db.rpc("shared_address_for_person", { p_person_id: round.person_id });
        if (read.error && forHold) fail("Reading the shared address failed", read.error);
        if (read.error) {
          logEvent("round_shared_address_failed", { round_id: roundId, person_id: round.person_id });
          unread = true;
        } else if (read.data && typeof read.data === "object") shared = read.data as AddressColumns;
      }
      const a: AddressColumns = shared ?? p;
      const ideaState = round.status === "scheduled" || round.status === "needs_address" || round.status === "generating"
        ? await readIdeaState(roundId, round.person_id)
        : { hasFacts: true, hasListGifts: false, ideaRunsLeft: true, ideaRunsSpent: false, ranIdeas: false, ranSinceNoIdeas: false, waitingOnCredit: false, paid: true, ideaEngineOn: true };
      const draftOf = (x: AddressColumns) => ({
        firstName: x.recipient_first_name,
        lastName: x.recipient_last_name,
        line1: x.address_line1,
        line2: x.address_line2,
        city: x.city,
        state: x.state,
        zip: x.zip,
        country: x.country,
      });
      const restored = round.status === "generating" ? await readRestored(db, roundId, ideas.data.map((i) => i.id)) : null;
      // Whether a card is saved now, only when a card gift needs one: its email says what to do.
      // Only the answer is kept, never the card's id.
      let hasCard = false;
      let ideasPaused = false;
      if (orders.data.some((o) => o.funding_mode === "connect" && o.failure_type === "card_needed")) {
        const acct = await concierge.from("accounts").select("stripe_payment_method_id").eq("user_id", round.user_id).maybeSingle();
        if (acct.error) fail("Reading whether a card is saved failed", acct.error);
        hasCard = !!acct.data?.stripe_payment_method_id;
        ideasPaused = !hasCard && !(await hasPaidFeatures(db, round.user_id));
      }
      return {
        userId: round.user_id,
        personId: round.person_id,
        personName: p.name,
        occasionKind: occasion.data.kind as OccasionKind,
        occasionDate: round.occasion_date,
        shipByDeadline: round.ship_by_deadline,
        // The same format check as the address form (T51): an incomplete import still asks.
        askAddress: forHeadsUp && !unread && !isShippableAddress(draftOf(a)),
        hasSharedAddress: shared !== null && isShippableAddress(draftOf(shared)),
        openQuestions: open.length,
        ideas: ideas.data.map((i) => ({
          id: i.id,
          title: i.title,
          totalCents: i.est_total_cents,
          overBudget: i.over_budget,
          arriveBy: i.arrive_by,
          reason: i.reason,
          store: i.retailer,
          fromList: i.source === "list",
        })),
        restored,
        ...ideaState,
        orders: orders.data.map((o) => ({
          id: o.id,
          ideaId: o.idea_id,
          title: (o.gift_ideas as { title: string } | null)?.title ?? "gift",
          store: (o.gift_ideas as { retailer: string | null } | null)?.retailer ?? null,
          shipCity: o.ship_city,
          status: o.status,
          sent: o.provider_order_id !== null,
          holdReason: o.hold_reason,
          failureType: o.failure_type,
          failureCode: o.failure_code,
          resolved: o.resolved,
          failedAt: o.failed_at,
          failedAfterClose: o.failed_after_close,
          maxPriceCents: o.max_price_cents,
          feeCents: o.fee_cents,
          totalCents: o.total_cents,
          refundCents: o.refund_cents,
          deliveredAt: o.delivered_at,
          fundingMode: o.funding_mode,
          finalChargeCents: o.final_charge_cents,
          updatedAt: o.updated_at,
        })),
        hasCard,
        ideasPaused,
        personRemoved: p.deleted_at !== null,
        // Closed on a day before its ship-by day: not by the deadline.
        dateChanged: round.occasion_year === null,
        closedEarly: round.closed_at !== null && round.closed_at.slice(0, 10) < round.ship_by_deadline,
      };
    },

    async roundsWithRejectedAddresses() {
      const { data, error } = await concierge.rpc("rounds_with_rejected_addresses");
      if (error) fail("Loading rounds with rejected addresses failed", error);
      return (data ?? []) as string[];
    },

    async sharedAddressOwnerToTell(roundId) {
      const { data, error } = await concierge.rpc("shared_address_owner_to_tell", { p_round_id: roundId });
      if (error) fail("Finding the address's owner failed", error);
      return (data as string | null) ?? null;
    },

    async clearRejectedAddresses(roundId) {
      const { error } = await concierge.rpc("clear_rejected_addresses", { p_round_id: roundId });
      if (error) fail("Clearing rejected addresses failed", error);
    },

    async refresh(round) {
      const { data, error } = await concierge
        .from("gift_rounds")
        .select("status, ship_by_deadline, heads_up_on, attention_reason, hold_count")
        .eq("id", round.id)
        .single();
      if (error) fail("Reloading the round failed", error);
      return {
        ...round,
        status: data.status,
        shipByDeadline: data.ship_by_deadline,
        headsUpOn: data.heads_up_on,
        attentionReason: (data.attention_reason ?? null) as AttentionReason | null,
        holdCount: data.hold_count,
      };
    },

    async reconcile(roundId) {
      const { data, error } = await concierge.rpc("reconcile_round", { p_round_id: roundId });
      if (error) fail("Reconciling the round failed", error);
      return (data as RoundStatus | null) ?? null;
    },

    async release(roundId, lock) {
      const { data, error } = await concierge.rpc("release_round", { p_round_id: roundId, p_lock: lock.toISOString() });
      if (error) fail("Releasing the round failed", error);
      return data === true;
    },

    async cancelHeld(roundId) {
      const { data, error } = await concierge.rpc("cancel_held", { p_round_id: roundId, p_context: "deadline" });
      if (error) fail("Closing the round at its deadline failed", error);
      return (data as RoundStatus | null) ?? null;
    },

    async markHoldEmailed(roundId, reason) {
      const told = await concierge.rpc("set_last_emailed_reason", { p_round_id: roundId, p_reason: reason });
      if (told.error) fail("Saving the emailed reason failed", told.error);
    },

    async roundsMissingOrderedEmail() {
      // Rounds with an order that failed after the round closed and whose email isn't recorded
      // (rounds_missing_late_failure_email: only the unsent ones, never every late failure ever).
      const lateFailures = async (): Promise<string[]> => {
        const { data, error: lateError } = await concierge.rpc("rounds_missing_late_failure_email");
        if (lateError) fail("Loading late failures failed", lateError);
        return (data ?? []) as string[];
      };
      // Bounded to rounds that aren't finished: ordered or still needing the buyer.
      // Follow-up (past MVP scale): one SQL query with NOT EXISTS on round_sends, or a recent window.
      const { data: orders, error } = await concierge
        .from("orders")
        .select("id, round_id, gift_rounds!inner(status)")
        .in("status", ["placed", "shipped", "delivered"])
        .in("gift_rounds.status", ["ordered", "needs_attention"]);
      if (error) fail("Loading placed orders failed", error);
      if (!orders.length) return lateFailures();
      const roundIds = [...new Set(orders.map((o) => o.round_id))];
      const { data: sends, error: sendsError } = await concierge
        .from("round_sends")
        .select("step")
        .in("round_id", roundIds)
        .like("step", "ordered:%");
      if (sendsError) fail("Loading the ordered emails failed", sendsError);
      const told = new Set(sends.map((s) => s.step));
      const late = await lateFailures();
      return [...new Set([...orders.filter((o) => !told.has(`ordered:${o.id}`)).map((o) => o.round_id), ...late])];
    },

    async deliveredRoundsUntold() {
      const { data, error } = await concierge.rpc("delivered_rounds_untold");
      if (error) fail("Loading the delivered rounds failed", error);
      return (data ?? []).map((r) => ({ roundId: r.round_id, userId: r.user_id }));
    },

    async closeReactedRounds(today) {
      const { data, error } = await concierge.rpc("close_reacted_rounds", { p_today: today });
      if (error) fail("Closing the answered rounds failed", error);
      return data;
    },

    async reactionsDue(today) {
      const { data, error } = await concierge.rpc("reactions_due", { p_today: today });
      if (error) fail("Loading the rounds to ask about failed", error);
      return data.map((r) => ({ roundId: r.round_id, userId: r.user_id }));
    },

    async reactionGifts(roundId) {
      const { data: round, error } = await concierge
        .from("gift_rounds")
        .select("person_id, occasion_date, status, occasions!inner(kind), orders(id, status, created_at, gift_ideas!inner(title), reactions(id))")
        .eq("id", roundId)
        .eq("orders.status", "delivered")
        .order("created_at", { referencedTable: "orders" })
        .order("id", { referencedTable: "orders" })
        .single();
      if (error) fail("Loading the gifts to ask about failed", error);
      if (round.status !== "delivered") return null;
      const person = await db.from("people").select("name, deleted_at").eq("id", round.person_id).single();
      if (person.error) fail("Loading the round's person failed", person.error);
      if (person.data.deleted_at !== null) return null;
      return {
        personName: person.data.name,
        occasionKind: round.occasions.kind as OccasionKind,
        occasionDate: round.occasion_date,
        gifts: round.orders.filter((o) => o.reactions.length === 0).map((o) => ({ orderId: o.id, title: o.gift_ideas.title })),
      };
    },

    async trackingCandidates(today) {
      const { data, error } = await concierge.rpc("tracking_candidates", { p_today: today });
      if (error) fail("Loading the tracking candidates failed", error);
      return candidatesFrom(data);
    },

    async shippedUntold() {
      const { data, error } = await concierge.rpc("untold_shipped_orders");
      if (error) fail("Loading the untold shipped orders failed", error);
      return candidatesFrom(data);
    },
  };

  /** tracking_candidates' rows (and untold_shipped_orders', the same shape) with what only some emails say. */
  async function candidatesFrom(data: CandidateRow[]): Promise<TrackingCandidate[]> {
      // The store's name is said only in a store-cancelled email.
    const cancelled = data.filter((r) => r.status === "failed").map((r) => r.order_id);
    const stores = new Map<string, string | null>();
    const cards = new Map<string, { chargeCents: number | null }>();
    const moved = new Set<string>();
    if (cancelled.length) {
      const { data: rows, error: storeError } = await concierge
        .from("orders")
        .select("id, funding_mode, final_charge_cents, gift_ideas(retailer), gift_rounds(occasion_year)")
        .in("id", cancelled);
      if (storeError) fail("Loading the cancelled gifts' stores failed", storeError);
      for (const o of rows) {
        if (o.funding_mode === "connect") cards.set(o.id, { chargeCents: o.final_charge_cents });
        stores.set(o.id, (o.gift_ideas as { retailer: string | null } | null)?.retailer ?? null);
        if ((o.gift_rounds as { occasion_year: number | null } | null)?.occasion_year === null) moved.add(o.id);
      }
    }
    // The packages are said only in the shipped email, so only those still to be told are read.
    const shipped = data.filter((r) => r.status === "shipped" && !(r.sent_steps ?? []).includes(`shipped:${r.order_id}`)).map((r) => r.order_id);
    const packages = new Map<string, TrackedPackage[]>();
    if (shipped.length) {
      const { data: rows, error: pkgError } = await concierge.from("orders").select("id, packages").in("id", shipped);
      if (pkgError) fail("Loading the shipped gifts' packages failed", pkgError);
      for (const o of rows) packages.set(o.id, packagesFromZinc(o.packages));
    }
    return data.map((r) => ({
      userId: r.user_id,
      roundId: r.round_id,
      orderId: r.order_id,
      personName: r.person_name,
      occasionKind: r.occasion_kind as OccasionKind,
      occasionDate: r.occasion_date,
      title: r.title,
      status: r.status,
      estDeliveryDate: r.est_delivery_date ?? null,
      placedAt: r.placed_at ?? null,
      handlingDaysMax: r.handling_days_max ?? null,
      deliveryDaysMax: r.delivery_days_max ?? null,
      refundCents: r.refund_cents ?? null,
      ...(cards.has(r.order_id) ? { card: cards.get(r.order_id) } : {}),
      failureType: r.failure_type ?? null,
      resolved: r.resolved,
      store: stores.get(r.order_id) ?? null,
      dateChanged: moved.has(r.order_id),
      sentSteps: new Set((r.sent_steps ?? []) as StepKey[]),
      ...(packages.has(r.order_id) ? { packages: packages.get(r.order_id) } : {}),
    }));
  }
}
