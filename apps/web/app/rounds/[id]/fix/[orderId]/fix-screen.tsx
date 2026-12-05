"use client";

import { useState, useTransition } from "react";
import Link from "next/link";
import { classifyTotal, goodsCapCents, overBudgetLimitCents, type FeeInputs, possessive } from "@gifts-af/core";
import { IdeaPhoto } from "@/components/idea-photo";
import { chooseBy, shortDate } from "@/lib/occasion-format";
import { Button } from "@/components/ui/button";
import type { FeeSheet, RoundPageIdea, RoundPageOrder } from "@/modules/concierge";
import { money } from "@/app/people/[id]/money";
import { CARD_CODE_TITLE, PHONE_SETTINGS } from "../../../gift-status";
import { OverBudgetSheet } from "../../../over-budget-sheet";
import type { RemoveOffer } from "../../../failed-gift-choices";
import { firstName, WaysOut, type PickAgainResult, type SkipResult } from "../../../ways-out";
import {
  MoneyNotice,
  Outcome,
  UNKNOWN,
  outcomeWords,
  type BuyResult,
} from "../../../outcome";
import { AddCard, BuyingPaused, CapLine, CardMoneyNotice, CardReturnNotice, CostLine, FeeInfo, SavedCard, type StartCardResult } from "../../../card-ui";
import { storeOf } from "@/lib/store-label";
import {
  EMPTY_ADDRESS,
  OtherAddressForm,
  myAddressHref,
  personAddressHref,
  place,
  putShipTo,
  type Place,
  type RecipientAddress,
  type ShipChoice,
} from "../../../ship-to";

// The fix page for one failed gift (ALL-29 AC-14, AC-15, AC-15a, S3). Opening it costs nothing
// (AC-4a): today's price is looked up only when "Check today's price" is tapped, and the money
// notice sits by that button. Every button that buys has the money notice by it too (decision
// 53), and says it buys. A replacement over the budget asks first, as the round screen does,
// and only then reads "Buy anyway"; the server checks the budget and the allowance again. Below
// the buying, "Pick a different gift" and "Skip" are the ways out that buy nothing (WaysOut, T102).

export type FixResult = BuyResult;
export type CheckResult =
  /** `maxCents`: a card buyer's cap ("never charge more than") at today's price; null for a wallet buyer. */
  | { ok: true; oldCents: number; newCents: number; maxCents?: number | null }
  | {
      ok: false;
      error:
        | "not_allowed"
        | "no_card"
        | "not_current"
        | "not_open"
        | "unavailable"
        | "once"
        | "retried"
        | "zinc_off"
        | "session"
        | "bad_form";
    };

/**
 * A card buyer's fix page (mock-ups 3a to 3c). Paused: nothing to add or buy. No card: Add a card,
 * which comes back here and buys nothing. With one: the gift at today's price (or its saved
 * estimate), the cap ("never charge more than"), and Buy again.
 */
export type FixCard = {
  on: boolean;
  hasCard: boolean;
  fee: FeeSheet;
  /** Today's fee inputs, as the server judges a card buyer's charges (CardBuyer.payer.fees). */
  fees: FeeInputs;
  /** The price, shipping and tax alone of each idea that can be bought here, by id (cardGoods). */
  goodsFor: Record<string, number>;
  /** The return route's `card=`, when the buyer just came back from Stripe's page. */
  cardReturn: string | null;
  startCard: () => Promise<StartCardResult>;
  /** The cap ("never charge more than") for each idea that can be bought here, at its total on the page; null past the allowance. */
  maxFor: Record<string, number | null>;
};

export type FixScreenProps = {
  roundId: string;
  personId: string;
  personName: string;
  shipByDeadline: string;
  /** The unresolved failed order. */
  order: RoundPageOrder;
  /** The failed order's idea. */
  idea: RoundPageIdea | null;
  /** The next-best idea; null for address failures (they re-offer the same gift) or when none is left. */
  nextBest: RoundPageIdea | null;
  budgetCents: number | null;
  overBudgetPct: number;
  /** What the round's other live orders already hold. */
  committedCents: number;
  /** zinc_order_fee_cents, for the money notice. */
  feeCents: number;
  /** priceCheckNotice(zinc_lookup_cents) */
  priceCheckNotice: string;
  recipient: RecipientAddress;
  buyerAddress: Place | null;
  returnPath: string;
  checkPriceAction: (roundId: string, orderId: string) => Promise<CheckResult>;
  replaceAction: (
    roundId: string,
    orderId: string,
    form: FormData,
  ) => Promise<FixResult>;
  /** The round's occasion kind, for "Skip Nora's birthday"; null when it can't be read. */
  occasionKind: string | null;
  /** "Pick a different gift": only when this is the round's only gift still in play. */
  canPick: boolean;
  /** "Skip": only when no gift in the round is held, being ordered or on its way. */
  canSkip: boolean;
  pickAgainAction: (roundId: string, orderId: string) => Promise<PickAgainResult>;
  skipRoundAction: (roundId: string, shownOrderIds: string[]) => Promise<SkipResult>;
  /** Set for a card buyer; a wallet buyer sees the page as it was before cards. */
  card?: FixCard;
  /** "Remove this gift" (removeOffer); null when it isn't offered. */
  remove?: RemoveOffer | null;
  /** "See Jennifer's list", for a failed list buy; null otherwise. */
  listHref?: string | null;
  /** The title of the round's one other gift when it's on its way, for "… is still on its way." */
  onItsWay?: string | null;
};

const ADDRESS_FAILURES = new Set(["address_withdrawn", "address_rejected"]);

const WHAT_HAPPENED: Record<string, { title: string; body: string }> = {
  price_up: {
    title: "The price went up",
    body: "It cost more than you approved, so we didn't buy it.",
  },
  out_of_stock: {
    title: "It's out of stock",
    body: "The store ran out, so we didn't buy it.",
  },
  too_late: {
    title: "It can't arrive in time any more",
    body: "It wouldn't get there for the day, so we didn't buy it.",
  },
  address_withdrawn: {
    title: "The address isn't shared any more",
    body: "The address it was going to isn't shared now, so we didn't send it.",
  },
  address_rejected: {
    title: "The store couldn't ship to that address",
    body: "The address was refused, so we didn't send it.",
  },
  card_needed: {
    title: "Your card changed or couldn't be charged",
    body: "Nothing was bought.",
  },
  store_cancelled: {
    title: "The store cancelled it",
    body: "The money is back in your Zinc wallet. Choose another gift.",
  },
};
const FAILED_OTHER = {
  title: "The store couldn't take the order",
  body: "Something went wrong at the store, so we didn't buy it.",
};

/**
 * What happened to a card order, never in Zinc wallet words: a store cancel was charged and is
 * refunded in full; any other failure charged nothing, though the bank may show a hold for a
 * while, as the failure emails say. A plain store failure whose Zinc code we know says why.
 */
const phoneRefused = (failure: string, code: string | null) => failure === "failed" && code === "invalid_phone_number";

function cardWords(failure: string, code: string | null): { title: string; body: string } {
  if (failure === "card_needed") return WHAT_HAPPENED.card_needed;
  if (failure === "store_cancelled") return { title: "The store cancelled it", body: "The whole charge is refunded to your card, fee included. Choose another gift." };
  const byCode = failure === "failed" ? CARD_CODE_TITLE[code ?? ""] : undefined;
  const why = phoneRefused(failure, code) ? "The store couldn't use your phone number. Fix it in Settings, then try again." : "We didn't buy it.";
  const words = byCode ? { title: byCode, body: why } : (WHAT_HAPPENED[failure] ?? FAILED_OTHER);
  return { title: words.title, body: `${words.body} Nothing was charged. If you see a pending hold on your card, it will drop off.` };
}

const CHECK_WORDS: Record<
  Extract<CheckResult, { ok: false }>["error"],
  string
> = {
  once: "The price went up again, so we won't try this one a third time.",
  retried: "This gift was already tried again. Pick another gift.",
  unavailable: "We can't get today's price for this one.",
  not_allowed: "Checking prices isn't open on your account yet.",
  no_card: "Add a card first. Adding a card doesn't buy anything.",
  not_current: "This gift was already sorted out. Reload to see what happened.",
  not_open: "This gift can't be changed now. Reload to see what happened.",
  zinc_off: "Buying is switched off right now, so we didn't check the price.",
  session: "Your session ended. Sign in again.",
  bad_form: "That didn't work. Reload and try again.",
};

/** Errors that leave the page as it was, so the buyer can act and try again. */
const STAY = new Set([
  "busy",
  "session",
  "no_address",
  "price_changed",
  "needs_confirmation",
]);

/** One thing the buyer can buy here: a gift, at a total, to somewhere. */
type Target = {
  key: string;
  ideaId: string;
  totalCents: number;
  shownTotalCents?: number;
  shipTo?: ShipChoice;
  /** A card buyer's cap ("never charge more than") for it, sent back so nothing dearer is bought (AC-4). */
  maxCents?: number | null;
};

export function FixScreen(p: FixScreenProps) {
  const { roundId, order, idea, budgetCents, personName } = p;
  const failure = order.failureType ?? "failed";
  const words = order.fundingMode === "connect" ? cardWords(failure, order.failureCode ?? null) : (WHAT_HAPPENED[failure] ?? FAILED_OTHER);
  const addressFailure = ADDRESS_FAILURES.has(failure);

  const [check, setCheck] = useState<CheckResult | null>(null);
  const [checking, startChecking] = useTransition();
  const [pendingOver, setPendingOver] = useState<Target | null>(null);
  // The target "Yes, pick it" was said to.
  const [overOk, setOverOk] = useState<string | null>(null);
  const [result, setResult] = useState<FixResult | null>(null);
  const [error, setError] = useState<Extract<FixResult, { ok: false }> | null>(
    null,
  );
  const [thrown, setThrown] = useState(false);
  const [other, setOther] = useState(false);
  const [saveToPerson, setSaveToPerson] = useState(false);
  const [buying, startBuying] = useTransition();
  const maxFor = (ideaId: string) => p.card?.maxFor[ideaId] ?? null;
  // A card buyer's newer, higher cap ("never charge more than") per target, once the server said so (AC-4).
  const [maxNow, setMaxNow] = useState<Record<string, number>>({});
  const card = p.card;
  const maxOf = (t: Target) => maxNow[t.key] ?? t.maxCents ?? null;
  // A card buyer agrees to the cap a buy button sends, so it's always shown above that button.
  const capFor = (t: Target, gift: { productUrl: string | null; retailer: string | null }) => {
    const max = maxOf(t);
    if (!card || max === null || max <= t.totalCents) return null;
    return (
      <ul aria-label="If the price changes" className="flex flex-col">
        <CapLine store={storeOf(gift)} maxCents={max} totalCents={t.totalCents} />
      </ul>
    );
  };

  if (result) return <Outcome result={result} roundId={roundId} />;

  const fitFor = (totalCents: number) =>
    classifyTotal(p.committedCents + totalCents, budgetCents, p.overBudgetPct);

  function send(t: Target, over: boolean) {
    const form = new FormData();
    form.set("ideaId", t.ideaId);
    if (t.shownTotalCents !== undefined)
      form.set("shownTotalCents", String(t.shownTotalCents));
    if (over) form.set("over", "1");
    const max = maxOf(t);
    if (card && max !== null) form.set("shownMaxCents", String(max));
    if (t.shipTo) putShipTo(form, t.shipTo);
    setError(null);
    setThrown(false);
    startBuying(async () => {
      let r: FixResult;
      try {
        r = await p.replaceAction(roundId, order.id, form);
      } catch {
        setThrown(true);
        return;
      }
      if (!r.ok && r.error === "needs_confirmation") {
        // Over a budget the page didn't know about: ask first, as for any other.
        setOverOk(null);
        setPendingOver(t);
        return;
      }
      if (!r.ok && r.error === "price_changed" && card && r.neverMoreThanCents !== undefined) {
        const higher = r.neverMoreThanCents;
        setMaxNow((m) => ({ ...m, [t.key]: higher }));
      } else if (!r.ok && r.error === "price_changed") setCheck(null);
      if (!r.ok && STAY.has(r.error)) setError(r);
      else setResult(r);
    });
  }

  function attempt(t: Target) {
    const fit = fitFor(t.totalCents);
    if (fit === "dropped") return;
    if (fit === "over" && overOk !== t.key) {
      setPendingOver(t);
      return;
    }
    send(t, fit === "over" || overOk === t.key);
  }

  /** The button for a target: its own words, or "Buy anyway" once the buyer said yes. */
  function buyButton(t: Target, label: string, variant?: "outline") {
    const fit = fitFor(t.totalCents);
    if (fit === "dropped" && budgetCents !== null) {
      return (
        <p className="text-[13px] font-semibold text-destructive">
          {`Over the most you allowed (${money(overBudgetLimitCents(budgetCents, p.overBudgetPct))})`}
        </p>
      );
    }
    return (
      <Button
        type="button"
        variant={variant}
        className="h-auto w-full whitespace-normal py-3"
        disabled={buying}
        aria-busy={buying}
        onClick={() => attempt(t)}
      >
        {overOk === t.key ? `Buy anyway · ${money(t.totalCents)}` : label}
      </Button>
    );
  }

  function checkPrice() {
    startChecking(async () => {
      try {
        setCheck(await p.checkPriceAction(roundId, order.id));
      } catch {
        setCheck({ ok: false, error: "bad_form" });
      }
    });
  }

  /** The same gift's whole charge on this page: today's once checked, else its saved estimate. */
  const sameTotal = (i: RoundPageIdea) => (check?.ok ? check.newCents : i.totalCents);
  /** Its price, shipping and tax alone, from the same quote as sameTotal, for every place it shows. */
  function sameGoods(c: FixCard, i: RoundPageIdea): number {
    if (!check?.ok) return c.goodsFor[i.id];
    try {
      // Exact: each whole charge comes from one goods total.
      return goodsCapCents(check.newCents, c.fees);
    } catch {
      return check.newCents;
    }
  }

  /**
   * The same gift again by card, at today's price, then `label`: a card that couldn't be charged,
   * with a card saved now (3b, 3c), or a gift the store couldn't take, while it may be tried again.
   */
  function sameAgainBuy(c: FixCard, i: RoundPageIdea, label: string) {
    const saved = <SavedCard start={() => c.startCard()} />;
    const askFirst = i.livePrice && (check === null || (!check.ok && (check.error === "session" || check.error === "bad_form")));
    if (askFirst) {
      return (
        <div className="flex flex-col gap-2">
          {saved}
          {check && !check.ok && (
            <p role="alert" className="text-[13px] text-destructive">
              {CHECK_WORDS[check.error]}
            </p>
          )}
          <p role="note" className="rounded-lg bg-warning-soft px-2.5 py-2 text-[13px] text-warning">
            {p.priceCheckNotice}
          </p>
          <Button type="button" variant="outline" className="w-full" disabled={checking} aria-busy={checking} onClick={checkPrice}>
            Check today&apos;s price
          </Button>
        </div>
      );
    }
    // Checked, or it can't be: a gift that can't be priced today keeps its saved estimate, still capped.
    if (check && !check.ok && check.error !== "unavailable") {
      return (
        <p role="status" className="text-[15px]">
          {CHECK_WORDS[check.error]}
        </p>
      );
    }
    const total = sameTotal(i);
    const goods = sameGoods(c, i);
    const today = check?.ok ? check : null;
    // The server buys, and caps, only at this total (one quote for the page and the order).
    const target: Target = {
      key: "same",
      ideaId: i.id,
      totalCents: total,
      shownTotalCents: total,
      maxCents: today ? (today.maxCents ?? null) : maxFor(i.id),
    };
    const max = maxOf(target);
    return (
      <div className="flex flex-col gap-2">
        <ul aria-label="What it costs" className="flex flex-col gap-1.5 rounded-xl border border-border p-3 text-[15px]">
          <CostLine label={today ? "Today's price, shipping and tax" : "Price, shipping and tax"} value={money(goods)} />
          <CostLine
            label={c.fee.label}
            value={money(total - goods)}
            extra={<FeeInfo fee={c.fee} gifts={1} goodsCents={goods} totalCents={total} capGoodsCents={null} maxChargeCents={max} />}
          />
          <CostLine label="Total" value={money(total)} strong />
          {max !== null && <CapLine store={storeOf(i)} maxCents={max} totalCents={total} />}
        </ul>
        {saved}
        <CardMoneyNotice feeLabel={c.fee.label} />
        {buyButton(target, `${label} · ${money(total)}`)}
      </div>
    );
  }

  const seeAll = (
    <Button asChild variant="outline">
      <Link href={`/rounds/${roundId}`}>See all ideas</Link>
    </Button>
  );

  const linkCls =
    "inline-flex min-h-11 items-center text-[15px] text-primary underline underline-offset-[3px]";

  // A list gift priced from the list (a store Zinc can only check) can't be priced again (T81):
  // after a price rise or a sell-out it's only removed or looked at on the list (T104). Its
  // address, card and store-retry fixes still buy it at the saved estimate.
  const fromListOnly = order.listBuy && !idea?.livePrice && (failure === "price_up" || failure === "out_of_stock");
  // A card buyer buys here only with paying by card on and a card saved; otherwise the page
  // offers Add a card, or says buying is paused (AC-12).
  const canBuyHere = (!card || (card.on && card.hasCard)) && !fromListOnly;
  const cardNeeded = failure === "card_needed";
  // A card gift the store couldn't take, while store_failure_retries_per_gift allows another try.
  const storeRetry = failure === "failed" && order.canRetry === true && card !== undefined;
  const sameAgain = cardNeeded || storeRetry;
  // A failed list buy with no same-gift fix (sold out, too late, a store refusal with no retry
  // left, or priced from the list) has nothing to choose by a day: only Remove and its list.
  const nothingToBuy = order.listBuy && (fromListOnly || !(sameAgain || addressFailure || (failure === "price_up" && idea?.livePrice)));
  const body = [
    words.body,
    p.onItsWay ? `${possessive(firstName(personName))} ${p.onItsWay} is still on its way.` : null,
    nothingToBuy ? null : `Choose by ${chooseBy(p.shipByDeadline)} to still arrive in time.`,
  ]
    .filter(Boolean)
    .join(" ");

  return (
    <>
      <section className="flex flex-col gap-2" aria-labelledby="fix-what">
        {cardNeeded ? (
          <div className="rounded-xl bg-warning-soft p-3 text-[15px]">
            <h2 id="fix-what" className="font-bold text-warning">
              {words.title}
            </h2>
            <p>{body}</p>
          </div>
        ) : (
          <>
            <h2 id="fix-what" className="text-[17px] font-bold">
              {words.title}
            </h2>
            <p className="text-[15px]">{body}</p>
            {order.fundingMode === "connect" && phoneRefused(failure, order.failureCode ?? null) && (
              <Button asChild variant="outline" className="self-start">
                <Link href={PHONE_SETTINGS}>Fix your phone in Settings</Link>
              </Button>
            )}
          </>
        )}
        {idea && (
          <div className="flex items-start gap-3 rounded-xl border border-border p-3">
            <IdeaPhoto url={idea.imageUrl} title={idea.title} />
            <span className="flex min-w-0 flex-col gap-0.5">
              <span className="text-[15px] font-semibold [overflow-wrap:anywhere]">
                {idea.title}
              </span>
              {failure === "price_up" && check?.ok ? (
                <span className="flex gap-2 text-[15px] tabular-nums">
                  <span className="text-muted-foreground line-through">
                    {money(check.oldCents)}
                  </span>
                  <span className="font-semibold">{card ? `Total ${money(check.newCents)}` : `Now ${money(check.newCents)}`}</span>
                </span>
              ) : sameAgain && canBuyHere ? (
                idea.arriveBy && <span className="text-[13px] text-muted-foreground">{`Arrives by ${shortDate(idea.arriveBy)}`}</span>
              ) : (
                <span className="text-[13px] tabular-nums text-muted-foreground">{`You approved ${money(idea.totalCents)}`}</span>
              )}
            </span>
            {card && sameAgain && canBuyHere && (
              <span className="ml-auto flex-none text-[15px] font-semibold tabular-nums">{money(sameGoods(card, idea))}</span>
            )}
          </div>
        )}
      </section>

      {card ? (
        canBuyHere && !sameAgain && <CardMoneyNotice feeLabel={card.fee.label} />
      ) : (
        !fromListOnly && <MoneyNotice feeCents={p.feeCents} />
      )}

      {card && <CardReturnNotice status={card.cardReturn} />}
      {card && !card.on && !fromListOnly && <BuyingPaused />}
      {card?.on && !card.hasCard && !fromListOnly && (
        <AddCard start={card.startCard}>
          <p className="text-center text-[13px] text-muted-foreground">
            Then you&apos;ll come back here and tap Buy again. <b>Adding a card doesn&apos;t buy anything.</b>
          </p>
        </AddCard>
      )}
      {card && canBuyHere && cardNeeded && idea && sameAgainBuy(card, idea, "Buy again")}
      {card && canBuyHere && storeRetry && idea && sameAgainBuy(card, idea, "Try this gift again")}

      {canBuyHere && failure === "price_up" && idea && !idea.livePrice && (
        <p role="status" className="text-[15px]">
          We can&apos;t check today&apos;s price for this one.
        </p>
      )}

      {canBuyHere && failure === "price_up" && idea?.livePrice && (
        <div className="flex flex-col gap-2">
          {check === null ||
          (!check.ok &&
            (check.error === "session" || check.error === "bad_form")) ? (
            <>
              {check && !check.ok && (
                <p role="alert" className="text-[13px] text-destructive">
                  {CHECK_WORDS[check.error]}
                </p>
              )}
              <p
                role="note"
                className="rounded-lg bg-warning-soft px-2.5 py-2 text-[13px] text-warning"
              >
                {p.priceCheckNotice}
              </p>
              <Button
                type="button"
                className="w-full"
                disabled={checking}
                aria-busy={checking}
                onClick={checkPrice}
              >
                Check today&apos;s price
              </Button>
            </>
          ) : check.ok ? (
            (() => {
              const t: Target = { key: "same", ideaId: idea.id, totalCents: check.newCents, shownTotalCents: check.newCents, maxCents: check.maxCents ?? null };
              return (
                <>
                  {capFor(t, idea)}
                  {buyButton(t, card ? `Buy at ${money(check.newCents)}` : `Buy at about ${money(check.newCents)}`)}
                </>
              );
            })()
          ) : (
            <p role="status" className="text-[15px]">
              {CHECK_WORDS[check.error]}
            </p>
          )}
        </div>
      )}

      {canBuyHere && addressFailure && idea && (
        <section className="flex flex-col gap-2" aria-labelledby="fix-where">
          <h2 id="fix-where" className="text-[17px] font-bold">
            Send it somewhere else
          </h2>
          {/* The three ways below share one cap; a newer one from the server, for any of them, is shown. */}
          {capFor({ key: "address", ideaId: idea.id, totalCents: idea.totalCents, maxCents: maxNow.buyer ?? maxNow.recipient ?? maxNow.other ?? maxFor(idea.id) }, idea)}
          {p.buyerAddress ? (
            buyButton(
              {
                key: "buyer",
                ideaId: idea.id,
                totalCents: idea.totalCents,
                maxCents: maxFor(idea.id),
                shipTo: { kind: "buyer" },
              },
              `Ship it to me · buy for ${card ? "" : "about "}${money(idea.totalCents)}`,
            )
          ) : (
            <Link href={myAddressHref(p.returnPath)} className={linkCls}>
              Add your address
            </Link>
          )}
          {p.recipient.kind === "none" && (
            <Link
              href={personAddressHref(p.personId, p.returnPath)}
              className={linkCls}
            >
              {`Add ${possessive(personName)} address`}
            </Link>
          )}
          {p.recipient.kind === "own" &&
            buyButton(
              {
                key: "recipient",
                ideaId: idea.id,
                totalCents: idea.totalCents,
                maxCents: maxFor(idea.id),
                shipTo: { kind: "recipient" },
              },
              `Ship to ${possessive(personName)} address in ${place(p.recipient)} · buy for ${card ? "" : "about "}${money(idea.totalCents)}`,
              "outline",
            )}
          {other ? (
            <OtherAddressForm
              start={EMPTY_ADDRESS}
              personName={personName}
              canSave={p.recipient.kind !== "shared"}
              saveToPerson={saveToPerson}
              onSaveToPerson={setSaveToPerson}
              submitLabel={`Ship it here · buy for ${card ? "" : "about "}${money(idea.totalCents)}`}
              onUse={(address) =>
                attempt({
                  key: "other",
                  ideaId: idea.id,
                  totalCents: idea.totalCents,
                  maxCents: maxFor(idea.id),
                  shipTo: {
                    kind: "other",
                    address,
                    saveToPerson: p.recipient.kind !== "shared" && saveToPerson,
                  },
                })
              }
              onCancel={() => setOther(false)}
            />
          ) : (
            <Button
              type="button"
              variant="outline"
              className="w-full"
              onClick={() => setOther(true)}
            >
              Another address
            </Button>
          )}
        </section>
      )}

      {canBuyHere && !addressFailure && !cardNeeded && !order.listBuy && p.nextBest && (
        <section className="flex flex-col gap-2" aria-labelledby="fix-next">
          <h2 id="fix-next" className="text-[17px] font-bold">
            Or the next-best idea
          </h2>
          <div className="flex items-start gap-3 rounded-xl border border-border p-3">
            <IdeaPhoto url={p.nextBest.imageUrl} title={p.nextBest.title} />
            <span className="flex min-w-0 flex-col gap-0.5">
              <span className="text-[15px] font-semibold [overflow-wrap:anywhere]">
                {p.nextBest.title}
              </span>
              <span className="text-[13px] tabular-nums text-muted-foreground">
                {[
                  money(p.nextBest.totalCents),
                  p.nextBest.arriveBy
                    ? `by ${shortDate(p.nextBest.arriveBy)}`
                    : null,
                ]
                  .filter(Boolean)
                  .join(" · ")}
              </span>
            </span>
          </div>
          {capFor({ key: `next:${p.nextBest.id}`, ideaId: p.nextBest.id, totalCents: p.nextBest.totalCents, maxCents: maxFor(p.nextBest.id) }, p.nextBest)}
          {buyButton(
            {
              key: `next:${p.nextBest.id}`,
              ideaId: p.nextBest.id,
              totalCents: p.nextBest.totalCents,
              maxCents: maxFor(p.nextBest.id),
            },
            "Buy this instead",
            failure === "price_up" || storeRetry ? "outline" : undefined,
          )}
        </section>
      )}

      {thrown && (
        <p role="alert" className="text-[13px] text-destructive">
          {UNKNOWN}
        </p>
      )}
      {error && (
        <div
          role="alert"
          className="flex flex-col gap-1 text-[13px] text-destructive"
        >
          <span className="font-semibold">{outcomeWords(error).title}</span>
          <span>
            {error.error === "no_address"
              ? "Check the address, or choose another."
              : error.error === "price_changed" && card && error.neverMoreThanCents !== undefined
                ? `The most we'd charge is now ${money(error.neverMoreThanCents)}. Nothing was bought. Tap Buy again to agree to it.`
                : outcomeWords(error).body}
          </span>
        </div>
      )}

      {/* "Pick a different gift" opens every idea, so "See all ideas" only when it can't. A
          failed list buy is fixed as the same gift or removed, never swapped for an idea (T104). */}
      {!p.canPick && !order.listBuy && seeAll}
      <WaysOut
        roundId={roundId}
        orderId={order.id}
        giftTitle={idea?.title ?? order.title}
        failureType={order.failureType}
        personName={p.personName}
        occasionKind={p.occasionKind}
        canPick={p.canPick}
        canSkip={p.canSkip}
        pickAction={p.pickAgainAction}
        skipAction={p.skipRoundAction}
        shownOrderIds={[order.id]}
        remove={p.remove ?? null}
        listHref={p.listHref ?? null}
      />

      <OverBudgetSheet
        open={pendingOver !== null}
        totalCents={p.committedCents + (pendingOver?.totalCents ?? 0)}
        budgetCents={budgetCents}
        yesLabel={
          pendingOver?.key === "other"
            ? `Buy anyway · ${money(pendingOver.totalCents)}`
            : undefined
        }
        onYes={() => {
          if (!pendingOver) return;
          setPendingOver(null);
          // "Another address" was its own Buy: send it now. Elsewhere the button now reads "Buy anyway".
          if (pendingOver.key === "other") send(pendingOver, true);
          else setOverOk(pendingOver.key);
        }}
        onKeep={() => setPendingOver(null)}
      />
    </>
  );
}
