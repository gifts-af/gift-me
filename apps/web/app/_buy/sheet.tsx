"use client";

import { useRef, useState, useTransition, type ReactNode } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { possessive, type OccasionKind } from "@gifts-af/core";
import { PageTitle } from "@/components/app-shell/page-frame";
import { IdeaPhoto } from "@/components/idea-photo";
import { Button } from "@/components/ui/button";
import { NativeSelect } from "@/components/ui/native-select";
import { ListBuySlotContext, type ListBuySlot } from "@/lib/list-buy-slot";
import { OCCASION_NAMES, shortDate } from "@/lib/occasion-format";
import { cn } from "@/lib/utils";
import { money } from "@/app/people/[id]/money";
import { startCardAction } from "@/app/rounds/actions";
import { AddCard, CapLine, CardMoneyNotice, CostLine, FeeInfo, PhoneField, SavedCard } from "@/app/rounds/card-ui";
import { PHONE_SETTINGS } from "@/app/rounds/gift-status";
import { outcomeWords } from "@/app/rounds/outcome";
import { needsAddress, putShipTo, shipsToLabel, type RecipientAddress, type ShipChoice } from "@/app/rounds/ship-to";
import { ShipToDialog } from "@/app/rounds/[id]/buy/confirm-screen";
import { ChevronRight } from "lucide-react";
import type { ListBuyView } from "@/modules/concierge";
import { quoteGiftAction, type BuyDone, type BuyEntry, type BuyOpened, type BuyQuoted, type BuyRefused, type BuyTarget } from "./actions";
import { LegalLine } from "@/components/legal-line";

// The Buy sheet: Buy on the page it wraps, and the Buy page in place over it (T104, T111; mock-ups
// design/mockups/ALL-196-buy-from-list.html, owner-approved 2026-11-29). Every page that buys a
// gift from a person's list uses it, through the slot it provides (lib/list-buy-slot.tsx). Buy is
// a button: its tap runs a counted price check (checkAction), so nothing a prefetch loads can
// spend one (T80). The For picker switches occasions here, from the budget line the first view
// carries for each, with no server call. Each Ships to change asks the server for the figures
// there (quoteGiftAction), as the round's Buy page does, so the page never holds a tax rate (T116).
// Nothing is bought until Buy now (buyAction). The words for every refusal come from the server,
// which knows the person's name and the occasion.

type Check = (target: BuyTarget, occasionId: string | undefined, entry: BuyEntry) => Promise<BuyOpened | BuyRefused>;
type Buy = (form: FormData) => Promise<BuyDone | BuyRefused>;

/**
 * A gift Buy can be tapped on, as the page shows it. `claim`: someone's claim on it, which hides
 * "Claim it". `kind`: what `id` names when it isn't a list gift, an AI idea or a saved gift (the
 * direct buy), so one page can show both.
 */
export type BuyGift = { id: string; name: string; imageUrl: string | null; productUrl: string | null; claim?: unknown; kind?: "list" | "idea" | "saved" };

export type BuySheetProps = {
  /** The person the gift is bought for; null only with `explain`, when Buy can only say why. */
  personId: string | null;
  personName: string;
  /** The page's gifts. */
  gifts: BuyGift[];
  /** Gifts that show Buy, and gifts already on the buyer's orders. */
  buyable: string[];
  ordered: string[];
  checkAction: Check;
  buyAction: Buy;
  /** Which page this is, for the events (AC-15). */
  entry: BuyEntry;
  /** Where the page's back button goes, as "Jennifer's list". */
  backLabel: string;
  /** This page's path: refreshed after a buy. */
  returnPath: string;
  /** The occasion Buy is for when there's one (a round's): checked first, and named when it's too late (AC-2). */
  occasion?: { id: string; label: string };
  /** Buy can't be used here yet: it opens these words and body, with no server call. */
  explain?: { text: string; body?: ReactNode };
  /** The page offers Claim (the shared list, the round's "Buy it yourself"), so a gift we can't buy can be claimed here. */
  claimHere?: boolean;
  /**
   * What the page's gifts are: gifts on the person's list (the default), AI ideas on Gift ideas or
   * saved gifts (the direct buy). `gifts[].id` is the list gift's, the idea's or the saved gift's id.
   * A gift's own `kind` wins, so Gift ideas can show list gifts and AI ideas on one page.
   */
  kind?: BuyTarget["kind"];
  /** The page, which reads Buy from the slot this provides. */
  children: ReactNode;
};

/** The target Buy checks for one of the page's gifts. */
function targetOf(kind: BuyTarget["kind"], personId: string, id: string): BuyTarget {
  if (kind === "list") return { kind, personId, itemId: id };
  return kind === "idea" ? { kind, personId, ideaId: id } : { kind, personId, savedGiftId: id };
}

/** Buy now's form fields for what the Buy page's figures are for (the list gift, when a direct gift is on their list). */
function sourceFields(s: ListBuyView["gift"]["source"]): { kind: BuyTarget["kind"]; itemId: string } {
  if (s.kind === "list") return { kind: "list", itemId: s.listItemId };
  return s.kind === "idea" ? { kind: "idea", itemId: s.ideaId } : { kind: "saved", itemId: s.savedGiftId };
}

type Claim = (() => void) | undefined;
type Screen =
  // `ask` counts Buy now's no_address answers: each one reopens "Where should it go?" on the page.
  | { kind: "open"; gift: BuyGift; opened: BuyOpened; claim: Claim; entry: BuyEntry; wasCents: number | null; alert: string | null; ask: number }
  | { kind: "refused"; gift: BuyGift; refused: BuyRefused; claim: Claim; entry: BuyEntry; afterBuy?: boolean }
  | { kind: "explain"; gift: BuyGift };

/** "birthday", "Christmas": as the occasion reads mid-sentence. */
const word = (kind: OccasionKind) => (kind === "birthday" || kind === "anniversary" ? OCCASION_NAMES[kind].toLowerCase() : OCCASION_NAMES[kind]);

/** Buy now's refusals that come before its check is used: the page stays, to fix and try again. */
const STAY = new Set(["bad_phone", "no_phone", "gift_message_too_long", "shown_changed"]);

const THROWN = "Something went wrong. Check Gifts in progress before trying again.";
const QUOTE_FAILED = "We couldn't price it for that address just now. Try again.";
const CHECK_FAILED = "We couldn't check the price just now. Try again in a few minutes.";

/** Buy on the page it wraps, its Buy page, and the line after a buy. */
export function BuySheet(p: BuySheetProps) {
  const router = useRouter();
  const [pendingId, setPendingId] = useState<string | null>(null);
  const [screen, setScreen] = useState<Screen | null>(null);
  const [bought, setBought] = useState<ReadonlySet<string>>(() => new Set());
  const [notice, setNotice] = useState<ReactNode>(null);
  const name = p.personName;

  async function check(gift: BuyGift, claim: Claim, entry: BuyEntry) {
    if (p.explain || !p.personId) {
      setScreen({ kind: "explain", gift });
      window.scrollTo?.(0, 0);
      return;
    }
    setPendingId(gift.id);
    setNotice(null);
    let r: BuyOpened | BuyRefused;
    try {
      r = await p.checkAction(targetOf(gift.kind ?? p.kind ?? "list", p.personId, gift.id), p.occasion?.id, entry);
    } catch {
      r = { ok: false, error: "unavailable", text: CHECK_FAILED };
    }
    setPendingId(null);
    setScreen(r.ok ? { kind: "open", gift, opened: r, claim, entry, wasCents: null, alert: null, ask: 0 } : { kind: "refused", gift, refused: r, claim, entry });
    window.scrollTo?.(0, 0);
  }

  function done(gift: BuyGift, r: BuyDone) {
    setScreen(null);
    const occasion = r.occasion ? `${possessive(name)} ${word(r.occasion)}` : name;
    if (r.outcome.status === "ordered") {
      setNotice(
        <p role="status" className="rounded-xl bg-success-soft p-3 text-[15px]">
          {`Ordered for ${occasion}. `}
          <Link href="/gifts" className="text-primary underline underline-offset-[3px]">
            See it in Gifts in progress
          </Link>
        </p>,
      );
    } else {
      const w = outcomeWords({ ok: true, status: r.outcome.status, reason: r.outcome.reason });
      // A phone the store refused is fixed in Settings first; buying again is on the gift's page.
      const phone = r.outcome.reason === "invalid_phone_number";
      setNotice(
        <p role="status" className="rounded-xl border border-border p-3 text-[15px]">
          {`${w.title}. ${w.body ?? ""} `}
          {phone && (
            <>
              <Link href={PHONE_SETTINGS} className="text-primary underline underline-offset-[3px]">
                Fix your phone in Settings
              </Link>
              {" · "}
            </>
          )}
          <Link href={`/rounds/${r.roundId}`} className="text-primary underline underline-offset-[3px]">
            See the gift
          </Link>
        </p>,
      );
    }
    setBought((prev) => new Set(prev).add(gift.id));
    router.refresh();
  }

  const close = () => {
    // A refused Buy now may mean the list changed (claimed, no longer shared): show it as it is now.
    if (screen?.kind === "refused" && screen.afterBuy) router.refresh();
    setScreen(null);
  };
  const back = (
    <Button type="button" variant="link" className="self-start px-0" onClick={close}>
      {`‹ ${p.backLabel}`}
    </Button>
  );
  const page = { back, backLabel: p.backLabel, name };

  let overlay: ReactNode = null;
  if (screen?.kind === "explain") {
    overlay = <Explain {...page} gift={screen.gift} text={p.explain?.text ?? ""} body={p.explain?.body} onClose={close} />;
  } else if (screen?.kind === "open" && p.personId) {
    overlay = (
      <BuyView
        // Keyed by the gift, not the check: fresh figures after a refusal keep the buyer's choices.
        key={screen.gift.id}
        {...page}
        personId={p.personId}
        entry={screen.entry}
        returnPath={p.returnPath}
        askedFor={p.occasion ?? null}
        opened={screen.opened}
        wasCents={screen.wasCents}
        alert={screen.alert}
        ask={screen.ask}
        buyAction={p.buyAction}
        onDone={(r) => done(screen.gift, r)}
        // New figures for another place: "Was" and words about the last place no longer apply.
        onQuoted={() => setScreen((s) => (s?.kind === "open" ? { ...s, wasCents: null, alert: null } : s))}
        onRefused={(r, shownTotalCents) => {
          // Nowhere to ship for the choice sent: ask for it here, keeping the note and the occasion.
          if (r.error === "no_address") {
            setScreen({ ...screen, alert: null, ask: screen.ask + 1 });
          } else if (STAY.has(r.error)) {
            // Refused before the check was used: the same page, to fix and tap Buy now again.
            // No phone saved any more (cleared in another tab): ask for it here, or every retry refuses again.
            const opened = r.error === "no_phone" ? { ...screen.opened, view: { ...screen.opened.view, needsPhone: true } } : screen.opened;
            setScreen({ ...screen, opened, alert: r.text });
          } else if (r.opened) {
            const priced = r.error === "price_changed";
            setScreen({ ...screen, opened: r.opened, wasCents: priced ? shownTotalCents : null, alert: priced ? null : r.text });
          } else {
            setScreen({ kind: "refused", gift: screen.gift, refused: r, claim: screen.claim, entry: screen.entry, afterBuy: true });
          }
        }}
      />
    );
  } else if (screen?.kind === "refused" && p.personId) {
    const claim = screen.claim;
    overlay = (
      <Refused
        {...page}
        gift={screen.gift}
        refused={screen.refused}
        claimHere={p.claimHere ?? false}
        personId={p.personId}
        onClose={close}
        onClaim={
          claim &&
          (() => {
            close();
            claim();
          })
        }
        onRetry={() => check(screen.gift, screen.claim, screen.entry)}
      />
    );
  }

  const slot: ListBuySlot = {
    ids: p.buyable.filter((id) => !bought.has(id)),
    pendingId,
    onBuy: (giftId, claim, from) => {
      const gift = p.gifts.find((g) => g.id === giftId);
      if (gift) void check(gift, claim, from ?? p.entry);
    },
    // A gift just bought reads as ordered at once; the refresh then brings it from the server.
    ordered: [...p.ordered, ...[...bought].filter((id) => !p.ordered.includes(id))],
    overlay,
    notice,
  };
  return <ListBuySlotContext.Provider value={slot}>{p.children}</ListBuySlotContext.Provider>;
}

/** The gift at the top of the Buy page. */
function GiftBox({ title, sub, photo, price }: { title: string; sub: string | null; photo: string | null; price: string | null }) {
  return (
    <div className="flex items-start gap-3 rounded-xl border border-border p-3">
      <IdeaPhoto url={photo} title={title} />
      <span className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span className="text-[15px] font-semibold [overflow-wrap:anywhere]">{title}</span>
        {sub && <span className="text-[13px] text-muted-foreground">{sub}</span>}
      </span>
      {price && <span className="flex-none text-[15px] font-semibold tabular-nums">{price}</span>}
    </div>
  );
}

type PageProps = { back: ReactNode; backLabel: string; name: string };

type BuyViewProps = PageProps & {
  personId: string;
  entry: BuyEntry;
  returnPath: string;
  /** The occasion the page asked for, named when it isn't offered (AC-2). */
  askedFor: { id: string; label: string } | null;
  opened: BuyOpened;
  /** The total shown before the price went up, for "Was". */
  wasCents: number | null;
  alert: string | null;
  /** Buy now's no_address answers so far; a new one reopens the dialog on the choice sent. */
  ask: number;
  buyAction: Buy;
  onDone: (r: BuyDone) => void;
  /** Figures came back for a new ship-to. */
  onQuoted: () => void;
  /** `shownTotalCents`: the Total the page showed when Buy now was tapped, for "Was". */
  onRefused: (r: BuyRefused, shownTotalCents: number) => void;
};

/** An over-budget figure, as budgetLine works it out on the server: what's ordered plus this Total, past the budget. */
function overBudget(budget: ListBuyView["budget"], totalCents: number): number | null {
  if (!budget) return null;
  const over = budget.orderedCents + totalCents - budget.budgetCents;
  return over > 0 ? over : null;
}

/** The Buy page (AC-3, AC-4, AC-13): today's figures, For, Ships to, the gift note, the card, Buy now. */
function BuyView({ back, name, personId, entry, returnPath, askedFor, opened, wasCents, alert, ask, buyAction, onDone, onQuoted, onRefused }: BuyViewProps) {
  const v: ListBuyView = opened.view;
  // The figures for the ship-to chosen on this page, once one is; till then the view's, which are
  // for the default. Tied to the check they were saved on: fresh figures after a refusal bring a
  // new check, and the quote for the old one no longer counts.
  const [quoted, setQuoted] = useState<(BuyQuoted & { checkId: string }) | null>(null);
  const live = quoted?.checkId === v.checkId ? quoted : null;
  const quote = live ? live.quote : v.quote;
  // The "never more than" the page shows, sent back with Buy now so it buys only under that one.
  const neverMoreThan = live ? live.neverMoreThanCents : v.neverMoreThanCents;
  const [quoting, setQuoting] = useState(false);
  const [quoteAlert, setQuoteAlert] = useState<string | null>(null);
  // The check whose quote for the chosen ship-to failed. Its figures are for the last place, so
  // Buy now stays off until a quote for this one comes back, as on the round's buy screen; a fresh
  // view after a refusal (a new check) is priced where it ships, so it clears this.
  const [failedOn, setFailedOn] = useState<string | null>(null);
  const quoteFailed = failedOn === v.checkId;
  // Only the latest ask's answer counts, so a slow one can't put back an earlier place's figures.
  const quoteAsk = useRef(0);
  const [occasionId, setOccasionId] = useState(v.occasionId);
  const [phone, setPhone] = useState("");
  // The person first, even when only the buyer has an address: it's their gift, and the round's
  // Buy page starts there too. With none on file the row asks for theirs.
  const [choice, setChoice] = useState<ShipChoice>({ kind: "recipient" });
  const recipient: RecipientAddress = v.shipTo.recipient
    ? { kind: v.shipTo.recipient.shared ? "shared" : "own", city: v.shipTo.recipient.city, state: v.shipTo.recipient.state }
    : { kind: "none" };
  const buyerAddress = v.shipTo.buyer;
  const noAddress = needsAddress(choice, recipient, buyerAddress);
  // Each opening remounts the dialog (`n`), so it starts on the choice it was opened for; `ask`
  // shows that choice's form even with one on file, after the server found none.
  const [ship, setShip] = useState<{ open: boolean; n: number; kind: ShipChoice["kind"]; ask: boolean }>({ open: false, n: 0, kind: "recipient", ask: false });
  const openShip = (kind: ShipChoice["kind"], askFor = false) => setShip((s) => ({ open: true, n: s.n + 1, kind, ask: askFor }));
  const [asked, setAsked] = useState(ask);
  if (asked !== ask) {
    setAsked(ask);
    openShip(choice.kind, true);
  }
  /**
   * Where it ships changed: the figures are asked for again, for the new place, on the current check.
   * `keepWords`: a re-quote after shown_changed, whose words stay up with the new figures.
   */
  function chooseShipTo(c: ShipChoice, keepWords = false) {
    setChoice(c);
    const n = ++quoteAsk.current;
    setQuoteAlert(null);
    // Nowhere to ship yet: nothing to price, and Buy now asks for the address before sending anything.
    if (needsAddress(c, recipient, buyerAddress)) {
      setQuoted(null);
      setQuoting(false);
      setFailedOn(null);
      return;
    }
    setQuoting(true);
    const form = new FormData();
    const target = sourceFields(v.gift.source);
    const checkId = v.checkId;
    form.set("kind", target.kind);
    form.set("personId", personId);
    form.set("itemId", target.itemId);
    form.set("checkId", checkId);
    putShipTo(form, c);
    quoteGiftAction(form).then(
      (r) => {
        if (n !== quoteAsk.current) return;
        setQuoting(false);
        if (r.ok) {
          setQuoted({ ...r, checkId });
          setFailedOn(null);
          if (!keepWords) onQuoted();
        } else {
          // Nothing was saved for the new place: the figures shown are the last place's, so Buy now waits.
          setQuoteAlert(r.text);
          setFailedOn(checkId);
        }
      },
      () => {
        if (n !== quoteAsk.current) return;
        setQuoting(false);
        setQuoteAlert(QUOTE_FAILED);
        setFailedOn(checkId);
      },
    );
  }
  const [noteOpen, setNoteOpen] = useState(false);
  const [note, setNote] = useState("");
  const [thrown, setThrown] = useState(false);
  const [pending, startTransition] = useTransition();

  const chosen = v.occasions.find((o) => o.occasionId === occasionId) ?? v.occasions[0];
  const blocked = chosen.blocked ? (opened.blockedText[chosen.occasionId] ?? null) : null;
  // Worked out again for whichever occasion is picked, at the Total shown; Buy now's server check
  // stays the authority (needs_confirmation).
  const overCents = overBudget(chosen.budget, quote.totalCents);
  const over = overCents !== null;
  const total = money(quote.totalCents);
  const label = over ? `Buy anyway · ${total}` : wasCents !== null ? `Buy at ${total}` : `Buy now · ${total}`;
  const w = word(chosen.kind);
  const inTimeFor = chosen.kind === "birthday" || chosen.kind === "anniversary" ? `${possessive(name)} ${w}` : w;

  function buy() {
    // Nowhere to ship yet: ask on this page, so the note and the occasion stay, and send nothing.
    if (noAddress) {
      openShip(choice.kind);
      return;
    }
    const form = new FormData();
    const target = sourceFields(v.gift.source);
    form.set("kind", target.kind);
    form.set("personId", personId);
    form.set("itemId", target.itemId);
    form.set("entry", entry);
    form.set("path", returnPath);
    form.set("occasionId", chosen.occasionId);
    form.set("checkId", v.checkId);
    // What the page shows, so the server buys only while that's still the most (T104).
    form.set("shownMaxCents", String(neverMoreThan));
    // Only from this button, in its "Buy anyway" state (AC-13).
    if (over) form.set("over", "1");
    putShipTo(form, choice);
    if (note.trim()) form.set("note", note);
    // Saved before the buy, as the round's Buy page saves it.
    if (v.needsPhone) form.set("phone", phone);
    setThrown(false);
    setQuoteAlert(null);
    const shownTotal = quote.totalCents;
    startTransition(async () => {
      let r: BuyDone | BuyRefused;
      try {
        r = await buyAction(form);
      } catch {
        setThrown(true);
        return;
      }
      if (r.ok) onDone(r);
      else {
        onRefused(r, shownTotal);
        // The check holds another place's cap: price this one again, which saves the cap shown.
        if (r.error === "shown_changed") chooseShipTo(choice, true);
      }
    });
  }

  const row = "flex min-h-12 items-center justify-between gap-3 px-3 text-left text-[15px]";
  return (
    <>
      {back}
      <PageTitle>{wasCents !== null ? "The price went up" : `Buy this for ${name}?`}</PageTitle>
      <GiftBox
        title={v.gift.title}
        sub={
          wasCents !== null
            ? `${v.gift.store} · For ${OCCASION_NAMES[chosen.kind]}`
            : v.gift.source.kind !== "list"
              ? v.gift.store
              : `${v.gift.store} · ${v.gift.priced === "list" ? "Price from their list" : "From their list"}`
        }
        photo={v.gift.imageUrl}
        price={money(quote.priceCents)}
      />
      {(quoteAlert ?? alert) && (
        <div role="alert" className="flex flex-col gap-2 rounded-xl border border-border p-3 text-[15px] font-semibold">
          <span>{quoteAlert ?? alert}</span>
          {quoteFailed && !quoting && (
            <Button type="button" variant="outline" className="w-full" onClick={() => chooseShipTo(choice)}>
              Try again
            </Button>
          )}
        </div>
      )}

      {askedFor && !v.occasions.some((o) => o.occasionId === askedFor.id) && (
        // The occasion asked for can't take it at all: say so, never switch silently (AC-2).
        <p className="text-[15px] font-semibold">{`Too late for ${askedFor.label}.`}</p>
      )}
      <div className="flex flex-col gap-2 rounded-xl border border-border p-3">
        <label htmlFor="list-buy-for" className="text-[15px] font-semibold">
          For
        </label>
        <NativeSelect id="list-buy-for" value={occasionId} onChange={(e) => setOccasionId(e.target.value)}>
          {v.occasions.map((o) => (
            <option key={o.occasionId} value={o.occasionId}>
              {`${OCCASION_NAMES[o.kind]} · ${shortDate(o.occasionDate)}`}
            </option>
          ))}
        </NativeSelect>
        <span className="text-[13px] text-muted-foreground">
          <span className="font-semibold text-success">{`Arrives by ${shortDate(v.gift.arriveBy)}`}</span>
          {` · in time for ${inTimeFor}`}
        </span>
        <span className="text-[13px] text-muted-foreground">
          {chosen.firstGift ? `This counts as ${possessive(name)} ${w} gift. We'll stop ${w} reminders.` : `Joins ${possessive(name)} other ${w} gift.`}
        </span>
      </div>

      <ul aria-label="What it costs" className="flex flex-col gap-1.5 rounded-xl border border-border p-3 text-[15px]">
        {wasCents !== null ? (
          <>
            <CostLine label="Was" value={money(wasCents)} />
            <CostLine label="Now" value={total} strong />
          </>
        ) : (
          <>
            <CostLine label="Price, shipping and tax" value={money(quote.goodsCents)} />
            <CostLine
              label={v.fee.label}
              value={money(quote.totalCents - quote.goodsCents)}
              extra={<FeeInfo fee={v.fee} gifts={1} goodsCents={quote.goodsCents} totalCents={quote.totalCents} capGoodsCents={null} maxChargeCents={neverMoreThan} />}
            />
            <CostLine label="Total" value={total} strong />
          </>
        )}
        <CapLine store={v.gift.store} maxCents={neverMoreThan} totalCents={quote.totalCents} />
      </ul>
      {wasCents !== null && <p className="text-[15px] text-muted-foreground">Nothing was bought and your card wasn&apos;t charged.</p>}

      {chosen.budget && (
        <p className={cn("text-[13px]", over ? "font-semibold text-warning" : "text-muted-foreground")}>
          {[
            `Your ${money(chosen.budget.budgetCents)} ${w} budget for ${name}`,
            chosen.budget.orderedCents > 0 ? `${money(chosen.budget.orderedCents)} already ordered` : null,
            over ? `${money(overCents!)} over with this one` : null,
          ]
            .filter(Boolean)
            .join(" · ")}
        </p>
      )}

      {blocked ? (
        <>
          <p role="status" className="rounded-xl border border-border p-3 text-[15px] font-semibold">
            {blocked}
          </p>
          {chosen.blocked === "needs_you" && chosen.roundId && (
            <Button asChild variant="outline">
              <Link href={`/rounds/${chosen.roundId}`}>Review the gift</Link>
            </Button>
          )}
        </>
      ) : (
        <>
          <div className="flex flex-col rounded-xl border border-border">
            {/* As the round's Buy page draws it: with no address yet the row is the next thing to do, so it reads as one. */}
            <button type="button" onClick={() => openShip(choice.kind)} className={cn(row, noAddress && "rounded-t-[11px] bg-accent")}>
              <span className="text-muted-foreground">Ships to</span>
              <span className="flex min-w-0 items-center gap-1">
                <span className={cn("min-w-0 [overflow-wrap:anywhere]", noAddress && "font-semibold text-accent-foreground underline underline-offset-[3px]")}>
                  {shipsToLabel(choice, name, recipient, buyerAddress)}
                </span>
                <ChevronRight aria-hidden="true" className={cn("size-4 flex-none", noAddress ? "text-accent-foreground" : "text-muted-foreground")} />
              </span>
            </button>
            <div className="border-t border-border">
              {noteOpen ? (
                <div className="flex flex-col gap-1.5 p-3">
                  <label htmlFor="list-buy-note" className="text-[15px] font-semibold">
                    Gift note (optional)
                  </label>
                  <textarea
                    id="list-buy-note"
                    value={note}
                    maxLength={opened.giftMessageMax}
                    rows={3}
                    onChange={(e) => setNote(e.target.value)}
                    className="min-h-20 w-full resize-y rounded-md border border-input bg-background px-3 py-2.5 text-base"
                  />
                  <span className="text-right text-[13px] tabular-nums text-muted-foreground">{`${note.length} / ${opened.giftMessageMax}`}</span>
                </div>
              ) : (
                <button type="button" onClick={() => setNoteOpen(true)} className={cn(row, "w-full")}>
                  <span className="text-muted-foreground">Gift note</span>
                  <span className="text-primary underline underline-offset-[3px]">Add</span>
                </button>
              )}
            </div>
          </div>
          {v.needsPhone && <PhoneField value={phone} onChange={setPhone} hint="Stores need one for delivery. Asked once." />}
          {/* Stripe's page comes back to the person's page, which links to their list. */}
          <SavedCard start={() => startCardAction({ kind: "person", personId })} sub="Charged only when you tap Buy now." />
          <CardMoneyNotice feeLabel={v.fee.label} />
          {thrown && (
            <p role="alert" className="text-[13px] text-destructive">
              {THROWN}
            </p>
          )}
          <Button type="button" className="w-full" disabled={pending || quoting || quoteFailed} aria-busy={pending || quoting} onClick={buy}>
            {label}
          </Button>
          <LegalLine action="buying" />
        </>
      )}

      <ShipToDialog
        key={ship.n}
        open={ship.open}
        onOpenChange={(open) => setShip((s) => ({ ...s, open }))}
        startKind={ship.kind}
        ask={ship.ask}
        choice={choice}
        onChoose={chooseShipTo}
        personName={name}
        recipient={recipient}
        buyerAddress={buyerAddress}
        // The check read Settings, so a missing address there is known to be missing.
        buyerAddressUnread={false}
        // No one-off address here: a list buy ships to the person or to the buyer.
        offerOther={false}
      />
    </>
  );
}

type ExplainProps = PageProps & { gift: BuyGift; text: string; body: ReactNode; onClose: () => void };

/** Buy that can only say why, in the page's words, with nothing looked up. */
function Explain({ back, backLabel, name, gift, text, body, onClose }: ExplainProps) {
  return (
    <>
      {back}
      <PageTitle>{`Buy this for ${name}?`}</PageTitle>
      <GiftBox title={gift.name} sub={null} photo={gift.imageUrl} price={null} />
      <p role="status" className="rounded-xl border border-border p-3 text-[15px] font-semibold">
        {text}
      </p>
      {body}
      <Button type="button" variant="link" className="self-center" onClick={onClose}>
        {`Back to ${backLabel}`}
      </Button>
    </>
  );
}

type RefusedProps = PageProps & {
  gift: BuyGift;
  refused: BuyRefused;
  /** The page offers Claim, so "claim it here" is true. */
  claimHere: boolean;
  personId: string;
  onClose: () => void;
  /** Opens the gift's Claim box; undefined on a page with no Claim. */
  onClaim: (() => void) | undefined;
  onRetry: () => void;
};

/** Why it can't be bought (AC-5, AC-6, AC-15, AC-16, AC-17, refusals of Buy now), and the one thing to do next. */
function Refused({ back, backLabel, name, gift, refused: r, claimHere, personId, onClose, onClaim, onRetry }: RefusedProps) {
  const retry = ["busy", "generating", "unavailable", "check"].includes(r.error);
  // The page is out of date: only a reload can put it right.
  const reload = ["bad_form", "not_yours", "bad_dates", "address_changed"].includes(r.error);
  return (
    <>
      {back}
      <PageTitle>{`Buy this for ${name}?`}</PageTitle>
      <GiftBox title={gift.name} sub={null} photo={gift.imageUrl} price={null} />
      <p role="status" className="flex flex-col gap-0.5 rounded-xl border border-border p-3 text-[15px]">
        <b>{r.text}</b>
        {r.error === "unsupported" && (
          <span>{claimHere ? "Buy it on their site, then claim it here so nobody else does." : "Buy it on the store's site instead."}</span>
        )}
        {r.error === "out_of_stock" && claimHere && <span>Then claim it here so nobody else does.</span>}
      </p>
      {r.error === "needs_you" && r.roundId && (
        <Button asChild variant="outline">
          <Link href={`/rounds/${r.roundId}`}>Review the gift</Link>
        </Button>
      )}
      {r.error === "no_card" && (
        // Stripe's page comes back to the person's page, which links to their list.
        <AddCard start={() => startCardAction({ kind: "person", personId })} variant="outline" />
      )}
      {r.error === "no_occasion" && r.noOccasion === "none" && (
        <Button asChild variant="outline">
          <Link href={`/people/${personId}`}>Add an occasion</Link>
        </Button>
      )}
      {(r.error === "unsupported" || r.error === "out_of_stock") && gift.productUrl && (
        <>
          <Button asChild variant="outline">
            <a href={gift.productUrl} target="_blank" rel="noopener noreferrer">
              Open the store&apos;s page
            </a>
          </Button>
          {onClaim && !gift.claim && (
            <Button type="button" variant="secondary" onClick={onClaim}>
              Claim it
            </Button>
          )}
        </>
      )}
      {retry && (
        <Button type="button" variant="outline" onClick={onRetry}>
          Try again
        </Button>
      )}
      {reload && (
        <Button type="button" variant="outline" onClick={() => window.location.reload()}>
          Reload
        </Button>
      )}
      <Button type="button" variant="link" className="self-center" onClick={onClose}>
        {`Back to ${backLabel}`}
      </Button>
    </>
  );
}
