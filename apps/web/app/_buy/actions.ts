"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import type { OccasionKind } from "@gifts-af/core";
import { errorFields, logEvent } from "@/lib/log";
import { addressReturnPath } from "@/lib/safe-next";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";
import { buyingWiring, lookupWiring, settingInt } from "@/lib/wiring";
import {
  buyGift,
  checkGift,
  costRecorder,
  quoteGift,
  listBuyRefusalText,
  saveCardPhone,
  type GiftOutcome,
  type GiftSource,
  type ListBuyDeps,
  type ListBuyError,
  type ListBuyRefusal,
  type ListBuyView,
  type ShipTo,
} from "@/modules/concierge";

// Buy, the quote for another ship-to, and Buy now, for every page that buys a gift straight (T104,
// T111). Every input is checked
// here first (E4). The buyer is always the session's user. The page names the gift by a target: a
// person and a gift on their list, an AI idea on their Gift ideas, or a saved gift. The person
// must be one of the buyer's own (read here for the name, and again by the concierge's
// readContext); a list gift must be shared with them (readContext and buy_list_gift), and an idea
// or a saved gift be the buyer's own for that person (readContext and buy_direct_gift), so a
// forged target buys nothing. Buy is a tap that runs
// checkGiftAction, never a link a prefetch could load, because it costs a counted price lookup
// (T80). The words for each refusal come from the concierge (listBuyRefusalText), with the
// person's name and the occasion picked.

/** The Buy page's figures, with what to say for each occasion Buy now can't be used for. */
export type BuyOpened = {
  ok: true;
  view: ListBuyView;
  personName: string;
  /** Why Buy now is closed for an occasion (AC-6), by occasion id. */
  blockedText: Record<string, string>;
  /** zinc_gift_message_max_chars, for the gift note. */
  giftMessageMax: number;
};

/** A refusal and its words. `opened`: fresh figures to buy from (changed, price_changed, needs_confirmation). */
export type BuyRefused = {
  ok: false;
  error: ListBuyError | "session" | "bad_form";
  text: string;
  /** The round that needs the buyer first (needs_you). */
  roundId?: string;
  noOccasion?: "none" | "too_late";
  opened?: BuyOpened;
};

export type BuyDone = { ok: true; roundId: string; outcome: GiftOutcome; occasion: OccasionKind | null };

/** The Buy page's figures at the ship-to just chosen; the check's "never more than" is re-saved for it. */
export type BuyQuoted = { ok: true; quote: ListBuyView["quote"]; neverMoreThanCents: number };

const Id = z.uuid();
const Target = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("list"), personId: Id, itemId: Id }).strict(),
  // The direct buy (behind direct_buy_enabled): an AI idea on Gift ideas, a saved gift.
  z.object({ kind: z.literal("idea"), personId: Id, ideaId: Id }).strict(),
  z.object({ kind: z.literal("saved"), personId: Id, savedGiftId: Id }).strict(),
]);
/** What Buy is for: a gift on a person's list, an AI idea on their Gift ideas, or a saved gift. */
export type BuyTarget = z.infer<typeof Target>;

/** The concierge's source for a target. */
function sourceOf(t: BuyTarget): GiftSource {
  if (t.kind === "list") return { kind: "list", listItemId: t.itemId };
  return t.kind === "idea" ? { kind: "idea", ideaId: t.ideaId } : { kind: "saved", savedGiftId: t.savedGiftId };
}
/** The ids an event carries for a target (E6): a list gift's as before, otherwise the idea's or saved gift's id. */
const targetIds = (t: BuyTarget): Record<string, string> => (t.kind === "list" ? { list_item_id: t.itemId } : { source_id: t.kind === "idea" ? t.ideaId : t.savedGiftId });
// Which page Buy was tapped on, for the events (AC-15).
const Entry = z.enum(["share", "box", "round", "ideas", "saved"]);
export type BuyEntry = z.infer<typeof Entry>;

const CheckInput = z.object({ target: Target, occasionId: Id.optional(), entry: Entry });
const Text = z.string().max(200);
const Typed = {
  firstName: Text.optional(),
  lastName: Text.optional(),
  line1: Text.optional(),
  line2: Text.optional(),
  city: Text.optional(),
  state: Text.optional(),
  zip: Text.optional(),
};
type TypedFields = { [K in keyof typeof Typed]?: string };
const ADDRESS_FIELDS = Object.keys(Typed) as (keyof typeof Typed)[];

/**
 * Where it ships, from the parsed form: the person or the buyer, with the address only when it was
 * typed. A second copy of the round actions' shipToOf, without "Another address": that one is
 * private to a server-action file. Null when address fields came without `line1`, which the page
 * never sends (putShipTo writes all seven or none), so a forged form is refused, not half-read.
 */
function shipToOf(f: { shipTo: "recipient" | "buyer" } & TypedFields): ShipTo | null {
  if (f.line1 === undefined) return ADDRESS_FIELDS.some((k) => f[k] !== undefined) ? null : { kind: f.shipTo };
  const text = (v: string | undefined) => v ?? "";
  return {
    kind: f.shipTo,
    address: { firstName: text(f.firstName), lastName: text(f.lastName), line1: f.line1, line2: text(f.line2), city: text(f.city), state: text(f.state), zip: text(f.zip) },
  };
}

/** The page's flattened target as a target. */
function targetOfFields(kind: "list" | "idea" | "saved", personId: string, itemId: string): BuyTarget {
  if (kind === "list") return { kind, personId, itemId };
  return kind === "idea" ? { kind, personId, ideaId: itemId } : { kind, personId, savedGiftId: itemId };
}

// The Buy page sends back the target its figures are for (the list gift, when a direct gift was on
// their list), flattened: `itemId` is the list gift's, the idea's or the saved gift's id, by kind.
// The quote reads the same fields: the check and where it ships.
const QuoteInput = z.object({
  kind: z.enum(["list", "idea", "saved"]),
  personId: Id,
  itemId: Id,
  checkId: Id,
  // Only the person or the buyer here; another address isn't offered on this page.
  shipTo: z.enum(["recipient", "buyer"]),
  ...Typed,
  // Only the round's "Another address" sends it, so here it's a forged form.
  saveToPerson: z.undefined(),
});
const QUOTE_KEYS = ["kind", "personId", "itemId", "checkId", "shipTo", "saveToPerson", ...ADDRESS_FIELDS];

const BuyInput = z.object({
  kind: z.enum(["list", "idea", "saved"]),
  personId: Id,
  itemId: Id,
  entry: Entry,
  // The page to refresh after a buy; only a page that buys is refreshed (addressReturnPath).
  path: z.string().max(500).optional(),
  occasionId: Id,
  checkId: Id,
  over: z.literal("1").optional(),
  // The "never more than" the page shows (from its latest quote), which Buy now buys under only when
  // it's the one saved on the check (T104). Required: a page opened before it was sent gets bad_form
  // ("Reload the page") at no cost, and the reloaded page sends it.
  shownMaxCents: z
    .string()
    .regex(/^[1-9][0-9]{0,8}$/)
    .transform(Number),
  // Only the person or the buyer here; another address isn't offered on this page.
  shipTo: z.enum(["recipient", "buyer"]),
  // An address typed in the "Where should it go?" dialog; `line1` marks it typed. Bounded as the
  // round's buy page bounds them; the address itself is checked in the module (checkAddress).
  ...Typed,
  // Saving to the person is how a typed person address works here, never a choice; only "Another
  // address" on the round's page sends this, so it's a forged form here.
  saveToPerson: z.undefined(),
  // An input bound, not the business limit: the module checks zinc_gift_message_max_chars (T23).
  note: z.string().max(2000).optional(),
  // The phone the page asks for when none is saved; an input bound, not a rule (saveCardPhone checks it).
  phone: z.string().max(40).optional(),
});

/**
 * A Buy page form read against its schema, with where it ships: null for a form the page never
 * sends (a bad field, or address fields without `line1`), which is bad_form.
 */
function parseForm<S extends typeof QuoteInput | typeof BuyInput>(form: FormData, schema: S, keys: string[]): (z.infer<S> & { shipTo: ShipTo }) | null {
  const get = (k: string) => {
    const v = form.get(k);
    return typeof v === "string" ? v : undefined;
  };
  const input = schema.safeParse(Object.fromEntries(keys.map((k) => [k, get(k)])));
  if (!input.success) return null;
  const shipTo = shipToOf(input.data);
  return shipTo === null ? null : ({ ...input.data, shipTo } as z.infer<S> & { shipTo: ShipTo });
}
const BUY_KEYS = ["kind", "personId", "itemId", "entry", "path", "occasionId", "checkId", "over", "shownMaxCents", "shipTo", "saveToPerson", ...ADDRESS_FIELDS, "note", "phone"];

const RELOAD = "Something changed. Reload the page.";
const refused = (error: "session" | "bad_form"): BuyRefused => ({
  ok: false,
  error,
  text: error === "session" ? "Your session ended. Sign in again." : RELOAD,
});

async function sessionUser(): Promise<string | null> {
  return (await (await createClient()).auth.getClaims()).data?.claims?.sub ?? null;
}

/** The person's name, only when they're one of the buyer's own people; null otherwise. */
async function personName(userId: string, personId: string): Promise<string | null> {
  const { data, error } = await createAdminClient()
    .from("people")
    .select("name")
    .eq("id", personId)
    .eq("user_id", userId)
    .is("deleted_at", null)
    .maybeSingle();
  if (error) throw new Error(`Loading the person failed: ${error.message}`);
  return data?.name ?? null;
}

/** Buying's deps, with the app's own Zinc key for the price lookups; a refusal when buying isn't wired here. */
async function deps(userId: string): Promise<ListBuyDeps | ListBuyError> {
  const now = new Date();
  const { purchase } = await buyingWiring(now, process.env, { user_id: userId });
  if (!purchase) return "off";
  const lookup = await lookupWiring(createAdminClient());
  if (!lookup) return "unavailable";
  return { ...purchase, lookup, recordCost: costRecorder(createAdminClient) };
}

async function opened(view: ListBuyView, name: string): Promise<BuyOpened> {
  const direct = view.gift.source.kind !== "list";
  const blockedText: Record<string, string> = {};
  for (const o of view.occasions) {
    if (o.blocked) blockedText[o.occasionId] = listBuyRefusalText({ ok: false, error: o.blocked }, { name, occasion: o.kind, direct });
  }
  return { ok: true, view, personName: name, blockedText, giftMessageMax: await settingInt(createAdminClient(), "zinc_gift_message_max_chars") };
}

/** `direct`: the buy is of an AI idea or a saved gift (a fresh view says what it is now). */
async function words(r: ListBuyRefusal, name: string, occasion: OccasionKind | null, direct = false): Promise<BuyRefused> {
  return {
    ok: false,
    error: r.error,
    text: listBuyRefusalText(r, { name, occasion, direct: r.view ? r.view.gift.source.kind !== "list" : direct }),
    ...(r.roundId ? { roundId: r.roundId } : {}),
    ...(r.noOccasion ? { noOccasion: r.noOccasion } : {}),
    ...(r.view ? { opened: await opened(r.view, name) } : {}),
  };
}

/** Not one of the buyer's people: only a forged or stale target gets here. */
const notYours = () => words({ ok: false, error: "not_yours" }, "", null);

/** Buy (AC-3): one counted price check, and the Buy page's figures. Writes nothing but the check. */
export async function checkGiftAction(target: BuyTarget, occasionId: string | undefined, entry: BuyEntry): Promise<BuyOpened | BuyRefused> {
  const input = CheckInput.safeParse({ target, occasionId, entry });
  if (!input.success) return refused("bad_form");
  const t = input.data.target;
  const personId = t.personId;
  const userId = await sessionUser();
  if (!userId) return refused("session");
  // One event per tap, ids and codes only (AC-15, E6).
  const ids = { user_id: userId, person_id: personId, ...targetIds(t), entry: input.data.entry };
  const tapped = (result: string) => logEvent("buy.check", { ...ids, source: t.kind, result });
  let name: string | null = null;
  try {
    name = await personName(userId, personId);
    if (name === null) {
      tapped("not_yours");
      return notYours();
    }
    const d = await deps(userId);
    if (typeof d === "string") {
      tapped(d);
      return words({ ok: false, error: d }, name, null, t.kind !== "list");
    }
    const ask = { userId, personId, source: sourceOf(t), ...(input.data.occasionId ? { occasionId: input.data.occasionId } : {}) };
    const r = await checkGift(ask, d);
    tapped("checkId" in r ? "opened" : r.error);
    return "checkId" in r ? opened(r, name) : words(r, name, null, t.kind !== "list");
  } catch (error) {
    // Nothing is bought by Buy, so a failure is safe to report as "try again".
    logEvent("list_buy.check_failed", { ...ids, ...errorFields(error) });
    return words({ ok: false, error: "unavailable" }, name ?? "", null);
  }
}

/** The occasion's kind, for the words; null when it isn't the buyer's. */
async function kindOf(userId: string, occasionId: string): Promise<OccasionKind | null> {
  const { data } = await createAdminClient().schema("concierge").from("occasions").select("kind").eq("id", occasionId).eq("user_id", userId).maybeSingle();
  return (data?.kind as OccasionKind | undefined) ?? null;
}

/**
 * Buy now (AC-7 to AC-13): buys under the cap ("never charge more than") saved with the check. Every failure
 * before buyFromList answers "try again", since nothing was bought. A throw from inside
 * buyFromList is left to the page on purpose, which says to check Gifts in progress first: this
 * action can't tell where it failed, and a purchase may have gone through.
 */
export async function buyGiftAction(form: FormData): Promise<BuyDone | BuyRefused> {
  const f = parseForm(form, BuyInput, BUY_KEYS);
  if (f === null) return refused("bad_form");
  const shipTo = f.shipTo;
  const target = targetOfFields(f.kind, f.personId, f.itemId);
  const userId = await sessionUser();
  if (!userId) return refused("session");
  const ids = { user_id: userId, person_id: f.personId, ...targetIds(target), entry: f.entry };
  // One event per tap, ids and codes only, never the note (AC-15, E6).
  const tapped = (result: string, extra: object = {}) => logEvent("buy.buy_now", { ...ids, source: target.kind, result, ...extra });
  let found: string | null = null;
  let occasion: OccasionKind | null;
  let d: ListBuyDeps | ListBuyError;
  try {
    found = await personName(userId, f.personId);
    if (found === null) {
      tapped("not_yours");
      return notYours();
    }
    occasion = await kindOf(userId, f.occasionId);
    d = await deps(userId);
  } catch (error) {
    // Nothing is bought before buyFromList, so this one can say "try again".
    logEvent("list_buy.buy_failed", { ...ids, ...errorFields(error) });
    return words({ ok: false, error: "unavailable" }, found ?? "", null);
  }
  const name = found;
  if (typeof d === "string") {
    tapped(d);
    return words({ ok: false, error: d }, name, occasion, target.kind !== "list");
  }
  // Saved first, as the round's Buy page saves it: an order needs it, and it stays saved even if
  // this buy is refused.
  if (f.phone !== undefined) {
    let saved: Awaited<ReturnType<typeof saveCardPhone>>;
    try {
      saved = await saveCardPhone({ db: createAdminClient(), now: new Date() }, userId, f.phone);
    } catch (error) {
      // Still before buyFromList: nothing is bought, so this one can say "try again" too. Ids only (E6).
      logEvent("list_buy.phone_failed", { ...ids, ...errorFields(error) });
      return words({ ok: false, error: "unavailable" }, name, occasion);
    }
    if (saved === "bad_phone") {
      tapped("bad_phone");
      return words({ ok: false, error: "bad_phone" }, name, occasion);
    }
    // "not_card" (not a card buyer any more) falls through: buyFromList's gate refuses it in its own words.
  }
  const r = await buyGift(
    {
      userId,
      personId: f.personId,
      source: sourceOf(target),
      occasionId: f.occasionId,
      checkId: f.checkId,
      // Only the page's own "Buy anyway" sends it (AC-13).
      overBudgetConfirmed: f.over === "1",
      shownMaxCents: f.shownMaxCents,
      // A typed address is never logged (E6); the module refuses a bad one as no_address.
      shipTo,
      // Never logged (E6).
      giftMessage: f.note?.trim() ? f.note : null,
    },
    d,
  );
  if (!r.ok) {
    tapped(r.error);
    return words(r, name, occasion, target.kind !== "list");
  }
  tapped(r.outcome.status, { round_id: r.roundId });
  const path = addressReturnPath(f.path);
  if (path) revalidatePath(path.split(/[?#]/)[0]);
  return { ok: true, roundId: r.roundId, outcome: r.outcome, occasion };
}

const QUOTE_FAILED = "We couldn't price it for that address just now. Try again.";

/**
 * The Buy page's figures for the ship-to just chosen (T116): the price Buy showed, taxed where it
 * now ships, with the check's "never more than" re-saved for it. No lookup and nothing bought, so
 * any failure is "try again". A typed address is never logged (E6); the concierge logs the quote.
 */
export async function quoteGiftAction(form: FormData): Promise<BuyQuoted | BuyRefused> {
  const f = parseForm(form, QuoteInput, QUOTE_KEYS);
  if (f === null) return refused("bad_form");
  const shipTo = f.shipTo;
  const target = targetOfFields(f.kind, f.personId, f.itemId);
  const userId = await sessionUser();
  if (!userId) return refused("session");
  let name: string | null = null;
  try {
    name = await personName(userId, f.personId);
    if (name === null) return notYours();
    const d = await deps(userId);
    if (typeof d === "string") return words({ ok: false, error: d }, name, null, target.kind !== "list");
    const r = await quoteGift({ userId, personId: f.personId, source: sourceOf(target), checkId: f.checkId, shipTo }, d);
    if (!r.ok) return words(r, name, null, target.kind !== "list");
    return { ok: true, quote: r.quote, neverMoreThanCents: r.neverMoreThanCents };
  } catch (error) {
    // Nothing is bought by a quote. A re-show the database refused (too_high) is a bug, never a new price.
    logEvent("list_buy.quote_failed", { user_id: userId, person_id: f.personId, ...targetIds(target), check_id: f.checkId, ...errorFields(error) });
    return { ok: false, error: "unavailable", text: QUOTE_FAILED };
  }
}
