"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import type { OccasionKind } from "@gifts-af/core";
import { errorFields, logEvent } from "@/lib/log";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";
import { buyingWiring, lookupWiring, settingInt } from "@/lib/wiring";
import {
  buyFromList,
  checkListGift,
  costRecorder,
  listBuyRefusalText,
  saveCardPhone,
  type GiftOutcome,
  type ListBuyDeps,
  type ListBuyError,
  type ListBuyRefusal,
  type ListBuyView,
} from "@/modules/concierge";
import { getSharedList } from "@/modules/lists";

// Buy and Buy now on a shared list (T104). Every input is checked here first (E4). The buyer is
// always the session's user, and the person is the one this list is linked to for them, never
// anything the page sends. Buy is a tap that runs checkListGiftAction, never a link a prefetch
// could load, because it costs a counted price lookup (T80). The words for each refusal come
// from the concierge (listBuyRefusalText), with the person's name and the occasion picked.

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

const Id = z.uuid();
const CheckInput = z.object({ token: Id, itemId: Id, occasionId: Id.optional() });
const BuyInput = z.object({
  token: Id,
  itemId: Id,
  occasionId: Id,
  checkId: Id,
  over: z.literal("1").optional(),
  // Only the person or the buyer here; another address isn't offered on this page (AC-17).
  shipTo: z.enum(["recipient", "buyer"]),
  // An input bound, not the business limit: the module checks zinc_gift_message_max_chars (T23).
  note: z.string().max(2000).optional(),
  // The phone the page asks for when none is saved; an input bound, not a rule (saveCardPhone checks it).
  phone: z.string().max(40).optional(),
});

const RELOAD = "Something changed. Reload the page.";
const refused = (error: "session" | "bad_form"): BuyRefused => ({
  ok: false,
  error,
  text: error === "session" ? "Your session ended. Sign in again." : RELOAD,
});

async function sessionUser(): Promise<string | null> {
  return (await (await createClient()).auth.getClaims()).data?.claims?.sub ?? null;
}

type Target = { userId: string; personId: string; name: string };

/** The buyer, and the person this list is linked to for them; the gift must be on the list. */
async function target(token: string, itemId: string): Promise<Target | BuyRefused> {
  const userId = await sessionUser();
  if (!userId) return refused("session");
  const list = await getSharedList(token);
  if (!list) return { ok: false, error: "not_shared", text: "This gift is no longer shared." };
  // The owner and a list linked to nobody of theirs never show Buy: only a forged call gets here.
  if (list.isOwner || !list.viewer.signedIn || !list.linkedPerson) return refused("bad_form");
  if (!list.items.some((g) => g.id === itemId)) return { ok: false, error: "not_shared", text: "This gift is no longer shared." };
  return { userId, personId: list.linkedPerson.id, name: list.linkedPerson.name };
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
  const blockedText: Record<string, string> = {};
  for (const o of view.occasions) {
    if (o.blocked) blockedText[o.occasionId] = listBuyRefusalText({ ok: false, error: o.blocked }, { name, occasion: o.kind });
  }
  return { ok: true, view, personName: name, blockedText, giftMessageMax: await settingInt(createAdminClient(), "zinc_gift_message_max_chars") };
}

async function words(r: ListBuyRefusal, name: string, occasion: OccasionKind | null): Promise<BuyRefused> {
  return {
    ok: false,
    error: r.error,
    text: listBuyRefusalText(r, { name, occasion }),
    ...(r.roundId ? { roundId: r.roundId } : {}),
    ...(r.noOccasion ? { noOccasion: r.noOccasion } : {}),
    ...(r.view ? { opened: await opened(r.view, name) } : {}),
  };
}

/** Buy (AC-3): one counted price check, and the Buy page's figures. Writes nothing but the check. */
export async function checkListGiftAction(token: string, itemId: string, occasionId?: string): Promise<BuyOpened | BuyRefused> {
  const input = CheckInput.safeParse({ token, itemId, occasionId });
  if (!input.success) return refused("bad_form");
  const t = await target(input.data.token, input.data.itemId);
  if ("ok" in t) return t;
  try {
    const d = await deps(t.userId);
    if (typeof d === "string") return words({ ok: false, error: d }, t.name, null);
    const ask = { userId: t.userId, personId: t.personId, listItemId: input.data.itemId, ...(input.data.occasionId ? { occasionId: input.data.occasionId } : {}) };
    const r = await checkListGift(ask, d);
    return "checkId" in r ? opened(r, t.name) : words(r, t.name, null);
  } catch (error) {
    // Nothing is bought by Buy, so a failure is safe to report as "try again".
    logEvent("list_buy.check_failed", { user_id: t.userId, list_item_id: input.data.itemId, ...errorFields(error) });
    return words({ ok: false, error: "unavailable" }, t.name, null);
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
export async function buyFromListAction(form: FormData): Promise<BuyDone | BuyRefused> {
  const get = (k: string) => {
    const v = form.get(k);
    return typeof v === "string" ? v : undefined;
  };
  const input = BuyInput.safeParse({
    token: get("token"),
    itemId: get("itemId"),
    occasionId: get("occasionId"),
    checkId: get("checkId"),
    over: get("over"),
    shipTo: get("shipTo"),
    note: get("note"),
    phone: get("phone"),
  });
  if (!input.success) return refused("bad_form");
  const f = input.data;
  let t: Target | BuyRefused;
  try {
    t = await target(f.token, f.itemId);
  } catch (error) {
    // Nothing is tried yet. The person isn't known, and "unavailable"'s words don't name them.
    logEvent("list_buy.buy_failed", { list_item_id: f.itemId, ...errorFields(error) });
    return words({ ok: false, error: "unavailable" }, "", null);
  }
  if ("ok" in t) return t;
  let occasion: OccasionKind | null;
  let d: ListBuyDeps | ListBuyError;
  try {
    occasion = await kindOf(t.userId, f.occasionId);
    d = await deps(t.userId);
  } catch (error) {
    // Nothing is bought before buyFromList, so this one can say "try again".
    logEvent("list_buy.buy_failed", { user_id: t.userId, list_item_id: f.itemId, ...errorFields(error) });
    return words({ ok: false, error: "unavailable" }, t.name, null);
  }
  if (typeof d === "string") return words({ ok: false, error: d }, t.name, occasion);
  // Saved first, as the round's Buy page saves it: an order needs it, and it stays saved even if
  // this buy is refused.
  if (f.phone !== undefined) {
    let saved: Awaited<ReturnType<typeof saveCardPhone>>;
    try {
      saved = await saveCardPhone({ db: createAdminClient(), now: new Date() }, t.userId, f.phone);
    } catch (error) {
      // Still before buyFromList: nothing is bought, so this one can say "try again" too. Ids only (E6).
      logEvent("list_buy.phone_failed", { user_id: t.userId, list_item_id: f.itemId, ...errorFields(error) });
      return words({ ok: false, error: "unavailable" }, t.name, occasion);
    }
    if (saved === "bad_phone") return words({ ok: false, error: "bad_phone" }, t.name, occasion);
    // "not_card" (not a card buyer any more) falls through: buyFromList's gate refuses it in its own words.
  }
  const r = await buyFromList(
    {
      userId: t.userId,
      personId: t.personId,
      listItemId: f.itemId,
      occasionId: f.occasionId,
      checkId: f.checkId,
      // Only the page's own "Buy anyway" sends it (AC-13).
      overBudgetConfirmed: f.over === "1",
      shipTo: { kind: f.shipTo },
      // Never logged (E6).
      giftMessage: f.note?.trim() ? f.note : null,
    },
    d,
  );
  if (!r.ok) return words(r, t.name, occasion);
  revalidatePath(`/share/${f.token}`);
  return { ok: true, roundId: r.roundId, outcome: r.outcome, occasion };
}
