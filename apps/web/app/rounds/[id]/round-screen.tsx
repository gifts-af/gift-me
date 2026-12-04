"use client";

import { useEffect, useRef, useState, useTransition } from "react";
import Link from "next/link";
import {
  arrivalState,
  daysBetween,
  expectedArrival,
  FACT_VALUE_MAX,
  ideaBlock,
  overBudgetLimitCents,
  picksBar,
  trackingLink,
  type IdeaBlock,
  type RejectionCode,
  possessive,
} from "@gifts-af/core";
import { IdeaPhoto } from "@/components/idea-photo";
import { chooseBy, OCCASION_NAMES, shortDate } from "@/lib/occasion-format";
import { RESTORED_LINE } from "@/lib/restored-ideas";
import { storeLabel } from "@/lib/store-label";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { useListBuySlot, type ListBuySlot } from "@/lib/list-buy-slot";
import { useHydrated } from "@/lib/use-hydrated";
import { cn } from "@/lib/utils";
import type { BuyYourself, RejectionOutlook, RoundPageIdea, RoundPageOrder, RoundPageView } from "@/modules/concierge";
import { money } from "@/app/people/[id]/money";
import { deliveredText, failedOrderText } from "../gift-status";
import { OverBudgetSheet } from "../over-budget-sheet";
import { personAddressHref } from "../ship-to";
import { failedGiftChoices } from "../failed-gift-choices";
import { WaysOut, type PickAgainResult, type SkipResult } from "../ways-out";

// The round screen (ALL-29, design/plans/ALL-29-approval.md AC-5–AC-7, AC-9, AC-12, AC-13a,
// AC-17, AC-18, AC-29, AC-30): list gifts first, then the AI's ideas; tick one or more and go on
// to the confirm page; an over-budget pick only on purpose; "Your budget" when the round has
// none; and "None of these" with a reason. Nothing here buys: "Buy n gifts" is a link to the
// confirm page, whose button does (AC-4a). Bought gifts show where they are under "Your gifts",
// with "Mark as arrived" on a shipped one (design/plans/ALL-33-tracking.md). List gifts that
// aren't among the ideas get "Buy it yourself", and Buy through the list buy (T111) when the page
// wraps this in round-buy.tsx; the Buy page there opens in place of this screen.

export type RejectResult =
  | { ok: true; more: boolean; saved: boolean }
  | { ok: false; error: "not_found" | "busy" | "not_open" | "changed" | "too_long" | "sensitive" | "session" | "bad_form" };
export type BudgetResult = { ok: true } | { ok: false; error: string };
export type ArrivedAction = (roundId: string, orderId: string) => Promise<{ ok: boolean }>;
type OutlookInput = { code: RejectionCode; ownedIdeaId: string | null; text: string | null };

const CHIPS: { code: RejectionCode; label: string }[] = [
  { code: "has_it", label: "Already has one" },
  { code: "not_style", label: "Not their style" },
  { code: "too_pricey", label: "Too pricey" },
  { code: "too_generic", label: "Too generic" },
];

const REJECT_ERRORS: Record<Exclude<Extract<RejectResult, { ok: false }>["error"], "changed">, string> = {
  not_found: "That didn't go through. Reload and try again.",
  busy: "This round is busy right now. Try again in a minute.",
  not_open: "This round can't be changed now. Reload to see what happened.",
  too_long: `Keep it under ${FACT_VALUE_MAX} characters.`,
  sensitive: "We don't keep notes about health, religion, political parties or similar. Try wording it another way, or leave it blank.",
  session: "Your session ended. Sign in again.",
  bad_form: "That didn't go through. Reload and try again.",
};
const TRY_AGAIN = "That didn't go through. Try again.";

/**
 * A list gift from a store Zinc can only check has no live price: it's offered at the list's own
 * price, and says so (AC-27). Shared with the confirm page.
 */
export function listPriceNote(idea: Pick<RoundPageIdea, "source" | "livePrice">): string | null {
  return idea.source === "list" && !idea.livePrice ? "Price from their list" : null;
}

const BLOCKED: Record<IdeaBlock, string> = {
  not_shared: "No longer shared",
  claimed: "Someone else is getting this",
  own_order: "Already on one of your orders",
};

/** Why an idea can't be ticked, in words for the card; null when it can. */
function blockedBecause(idea: RoundPageIdea, ordered: Set<string>, toFix: Set<string>): string | null {
  if (ordered.has(idea.id)) return "Ordered";
  const block = ideaBlock(idea);
  if (block !== null && block !== "own_order") return BLOCKED[block];
  // Its order failed: the buyer's claim on it stays until it's fixed, but it isn't on an order.
  if (toFix.has(idea.id)) return "Needs a fix";
  // On one of this buyer's live orders, in this round or another (approve_round: already_bought).
  if (block !== null) return BLOCKED[block];
  // Chosen once, its order failed and was dropped or replaced: it stays listed, but can't be
  // bought again from here (drop_failed_order).
  return idea.status === "selected" ? "Couldn't be bought" : null;
}

function IdeaCard({
  idea,
  budgetCents,
  note,
  pickable,
  checked,
  onToggle,
}: {
  idea: RoundPageIdea;
  budgetCents: number | null;
  note: string | null;
  pickable: boolean | null;
  checked: boolean;
  onToggle: () => void;
}) {
  // A tick before the page has loaded shows, but the pick is never counted.
  const hydrated = useHydrated();
  const store = storeLabel(idea.retailer);
  const meta = [money(idea.totalCents), listPriceNote(idea), store, idea.arriveBy ? `by ${shortDate(idea.arriveBy)}` : null]
    .filter(Boolean)
    .join(" · ");
  const over = budgetCents !== null && idea.totalCents > budgetCents ? idea.totalCents - budgetCents : 0;
  const body = (
    <>
      <IdeaPhoto url={idea.imageUrl} title={idea.title} />
      <span className="flex min-w-0 flex-col gap-0.5">
        <span className="text-[15px] font-semibold [overflow-wrap:anywhere]">
          {idea.title}
          {over > 0 && (
            <span className="ml-2 inline-block rounded-md bg-warning-soft px-1.5 py-0.5 align-middle text-xs font-semibold text-warning">
              {`${money(over)} over`}
            </span>
          )}
        </span>
        <span className="text-[13px] text-muted-foreground">{meta}</span>
        {idea.reason && <span className="text-[13px]">{idea.reason}</span>}
        {note && <span className="text-[13px] font-semibold text-muted-foreground">{note}</span>}
      </span>
    </>
  );
  // A round that can't be bought from shows its ideas without boxes.
  if (pickable === null) {
    return <li className="flex items-start gap-3 rounded-xl border border-border p-3">{body}</li>;
  }
  return (
    <li>
      <label
        className={cn(
          "flex min-h-11 items-start gap-3 rounded-xl border border-border p-3",
          pickable ? "cursor-pointer" : "cursor-not-allowed opacity-50",
          checked && "border-primary ring-1 ring-primary",
        )}
      >
        <input
          type="checkbox"
          aria-label={idea.title}
          checked={checked}
          disabled={!pickable || !hydrated}
          onChange={onToggle}
          className="mt-1 size-5 flex-none accent-primary"
        />
        {body}
      </label>
    </li>
  );
}

/**
 * A list gift that isn't among the ideas: "Buy it yourself" at the store, and Buy through us when
 * the Buy sheet (round-buy.tsx) lists it. Buy is a button, since its tap checks a price (T80).
 */
function BuyYourselfRow({ item, buy }: { item: BuyYourself; buy: ListBuySlot | null }) {
  const meta = [item.priceCents !== null ? money(item.priceCents) : null, storeLabel(item.storeName)].filter(Boolean).join(" · ");
  // Just bought here: on the buyer's orders before the refresh brings it.
  const onMyOrder = item.onMyOrder || (buy?.ordered.includes(item.itemId) ?? false);
  const done = item.claimed || onMyOrder;
  const note = item.claimed ? "Someone else is getting this" : onMyOrder ? "Already on one of your orders" : item.claimedByMe ? "You claimed this" : null;
  const canBuy = !done && (buy?.ids.includes(item.itemId) ?? false);
  const busy = buy?.pendingId === item.itemId;
  const store = !done && item.productUrl && (
    <Button asChild variant="outline" size="sm" className={canBuy ? "flex-1" : "flex-none"}>
      <a href={item.productUrl} target="_blank" rel="noopener noreferrer">
        Buy it yourself
      </a>
    </Button>
  );
  return (
    <li className={cn("flex flex-col gap-2 rounded-xl border border-border p-3", done && "opacity-50")}>
      <div className="flex items-start gap-3">
        <IdeaPhoto url={item.imageUrl} title={item.name} />
        <span className="flex min-w-0 flex-1 flex-col gap-0.5">
          <span className="text-[15px] font-semibold [overflow-wrap:anywhere]">{item.name}</span>
          {meta && <span className="text-[13px] text-muted-foreground">{meta}</span>}
          {note && <span className="text-[13px] font-semibold text-muted-foreground">{note}</span>}
        </span>
        {!canBuy && store}
      </div>
      {canBuy && buy && (
        <div className="flex w-full gap-2">
          {/* The primary button, so it reads as tappable beside the outlined store link. */}
          <Button
            type="button"
            size="sm"
            className="flex-1"
            onClick={() => buy.onBuy(item.itemId)}
            disabled={buy.pendingId !== null}
            aria-busy={busy}
            aria-label={`Buy ${item.name}`}
          >
            {busy ? "Checking…" : "Buy"}
          </Button>
          {store}
        </div>
      )}
    </li>
  );
}

const CHIP = "self-start rounded-md bg-warning-soft px-1.5 py-0.5 text-xs font-semibold text-warning";
// Links in a status line keep a full tap target (phone-layout.ts).
const LINE_LINK = "inline-flex min-h-11 items-center font-semibold text-primary";

/** What the buyer does about a hold; the other holds are ours, or have nothing here to do. */
const HOLD_ACTS: Partial<Record<NonNullable<RoundPageView["hold"]>["kind"], string>> = {
  address: "Add address",
  change_address: "Change address",
  check_address: "Open the address",
  setup: "Finish setup",
  funds: "Top up your Zinc balance",
};

function Dot({ tone }: { tone: "moving" | "done" }) {
  return <span aria-hidden className={cn("inline-block size-2 flex-none rounded-full", tone === "done" ? "bg-success" : "bg-primary")} />;
}

/** Where a bought gift is: the status line, an amber chip when it may be late, and the refund for a store cancel. */
function GiftStatus({
  order,
  occasionDate,
  today,
  hold,
  holdHref,
  fixHref,
}: {
  order: RoundPageOrder;
  occasionDate: string;
  today: string;
  hold: RoundPageView["hold"];
  holdHref: string | null;
  fixHref: string | null;
}) {
  // Held with the round past choosing: it's cancelled at the next daily look.
  if (order.status === "held" && hold === null) return <span className="text-[13px] font-semibold">Not ordered</span>;
  if (order.status === "held" && hold !== null) {
    // Another gift's hold: this one waits for it.
    if (!hold.orderIds.includes(order.id)) return <span className="text-[13px] font-semibold">Waiting to order</span>;
    const act = HOLD_ACTS[hold.kind];
    return (
      <>
        <span className={hold.kind === "waiting" ? "text-[13px] font-semibold" : CHIP}>{hold.text}</span>
        {hold.kind === "cancel_only" && (
          <span className="text-[13px] text-muted-foreground">
            The store couldn&apos;t use the address it was going to. Our email about this gift has a link to cancel it.
          </span>
        )}
        {act && holdHref && (
          <Button asChild variant="outline" size="sm" className="mt-1 self-start">
            <Link href={holdHref}>{act}</Link>
          </Button>
        )}
      </>
    );
  }
  if (order.status === "failed") {
    return (
      <>
        <span className={CHIP}>{failedOrderText(order)}</span>
        {fixHref && (
          <Link href={fixHref} className={cn(LINE_LINK, "self-start text-[13px]")}>
            Choose another gift
          </Link>
        )}
      </>
    );
  }
  if (order.status === "delivered") {
    return (
      <span className="flex items-center gap-1.5 text-[13px] font-semibold">
        <Dot tone="done" />
        {deliveredText(order.deliveredAt)}
      </span>
    );
  }
  if (order.status !== "shipped" && order.status !== "placed") {
    return <span className="text-[13px] font-semibold">Ordering</span>;
  }

  const expected = expectedArrival(order);
  const arrival = expected === null ? null : arrivalState(expected.date, occasionDate, today);
  const late = arrival === "late";
  const chip = expected !== null && late && (
    <span className={CHIP}>{`May arrive ${shortDate(expected.date)} · ${plural(daysBetween(occasionDate, expected.date), "day")} late`}</span>
  );
  if (order.status === "placed") {
    // Without a shipment, the store's own range says when it usually comes.
    const range = expectedArrival({ ...order, estDeliveryDate: null });
    return (
      <>
        {chip}
        <span className="text-[13px] font-semibold">{!late && range && arrivalState(range.date, occasionDate, today) !== "past" ? `Ordered · usually arrives by ${shortDate(range.date)}` : "Ordered"}</span>
      </>
    );
  }
  const link = order.packages.map(trackingLink).find((l) => l !== null) ?? null;
  return (
    <>
      {chip}
      <span className="flex flex-wrap items-center gap-x-1.5 text-[13px] font-semibold">
        <Dot tone="moving" />
        <span>{!late && expected ? `Shipped · ${arrival === "past" ? "was due" : "due"} ${shortDate(expected.date)}` : "Shipped"}</span>
        {link && (
          <>
            <span aria-hidden>{" · "}</span>
            <a href={link} target="_blank" rel="noopener noreferrer" className={LINE_LINK}>
              Track it ↗
            </a>
          </>
        )}
      </span>
    </>
  );
}

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

function ArrivedButton({ roundId, orderId, action }: { roundId: string; orderId: string; action: ArrivedAction }) {
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);
  function tap() {
    setError(null);
    startTransition(async () => {
      let ok = false;
      try {
        ok = (await action(roundId, orderId)).ok;
      } catch {
        ok = false;
      }
      // On success the page reloads with the gift delivered.
      if (!ok) setError("That didn't go through. Reload and try again.");
    });
  }
  return (
    <>
      <Button type="button" variant="outline" size="sm" className="mt-1 self-start" disabled={pending} onClick={tap}>
        Mark as arrived
      </Button>
      {error && (
        <p role="alert" className="text-[13px] text-destructive">
          {error}
        </p>
      )}
    </>
  );
}

function GiftRow({
  order,
  idea,
  roundId,
  occasionDate,
  today,
  hold,
  holdHref,
  fixHref,
  reactionHref,
  arrivedAction,
}: {
  order: RoundPageOrder;
  idea: RoundPageIdea | undefined;
  roundId: string;
  occasionDate: string;
  today: string;
  hold: RoundPageView["hold"];
  holdHref: string | null;
  fixHref: string | null;
  reactionHref: string | null;
  arrivedAction: ArrivedAction | null;
}) {
  const meta = [money(order.totalCents ?? idea?.totalCents ?? order.maxPriceCents), storeLabel(idea?.retailer ?? null)].filter(Boolean).join(" · ");
  return (
    <li className="flex items-start gap-3 rounded-xl border border-border p-3">
      <IdeaPhoto url={idea?.imageUrl ?? null} title={order.title} />
      <span className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span className="text-[15px] font-semibold [overflow-wrap:anywhere]">{order.title}</span>
        <span className="text-[13px] text-muted-foreground">{meta}</span>
        <GiftStatus order={order} occasionDate={occasionDate} today={today} hold={hold} holdHref={holdHref} fixHref={fixHref} />
        {order.status === "shipped" && arrivedAction && <ArrivedButton roundId={roundId} orderId={order.id} action={arrivedAction} />}
        {reactionHref && (
          <Link href={reactionHref} aria-label={`How did it go? ${order.title}`} className={cn(LINE_LINK, "self-start text-[13px]")}>
            How did it go?
          </Link>
        )}
      </span>
    </li>
  );
}

function BudgetField({ roundId, action }: { roundId: string; action: (roundId: string, form: FormData) => Promise<BudgetResult> }) {
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);
  function submit(form: FormData) {
    setError(null);
    startTransition(async () => {
      let result: BudgetResult;
      try {
        result = await action(roundId, form);
      } catch {
        result = { ok: false, error: TRY_AGAIN };
      }
      if (!result.ok) setError(result.error);
    });
  }
  return (
    <form action={submit} className="flex flex-col gap-1.5 rounded-xl border border-border p-3">
      <label htmlFor="round-budget" className="text-[15px] font-semibold">
        Your budget
      </label>
      <p className="text-[13px] text-muted-foreground">Optional. Saved for this person and occasion, and marks ideas over it.</p>
      <div className="flex gap-2">
        <input
          id="round-budget"
          name="budget"
          inputMode="decimal"
          placeholder="75"
          aria-invalid={error ? true : undefined}
          className="flex min-h-11 w-full rounded-md border border-input bg-background px-3 py-2.5 text-base placeholder:text-muted-foreground aria-[invalid=true]:border-destructive"
        />
        <Button type="submit" variant="outline" size="sm" disabled={pending} className="flex-none">
          Save budget
        </Button>
      </div>
      {error && (
        <p role="alert" className="text-[13px] text-destructive">
          {error}
        </p>
      )}
    </form>
  );
}

const UNREAD = "That didn't go through.";

/** How long typing pauses before the sheet asks again what the reason will do. */
const TYPING_PAUSE_MS = 400;

/** What the server says this reason will do, and nothing it didn't say. */
function outlookWords(o: RejectionOutlook): string {
  if (!o.more) return `No more new ideas this time. ${o.saves ? "The reason is saved, and these" : "These"} ideas stay here to buy.`;
  if (o.saves) return o.cheaper ? "The reason is saved, and the next ideas will cost less." : "The reason is saved for next time.";
  return o.cheaper ? "The next ideas will cost less." : "We'll leave these out this time.";
}

function NoneOfThese({
  roundId,
  ideas,
  rejectAction,
  outlookAction,
  onDone,
}: {
  roundId: string;
  /** The ideas still on offer, for "Which one?". */
  ideas: RoundPageIdea[];
  rejectAction: (roundId: string, form: FormData) => Promise<RejectResult>;
  outlookAction: (roundId: string, input: OutlookInput) => Promise<RejectionOutlook | null>;
  onDone: (more: boolean, saved: boolean) => void;
}) {
  const [open, setOpen] = useState(false);
  const [code, setCode] = useState<RejectionCode | null>(null);
  const [owned, setOwned] = useState<string | null>(null);
  const [text, setText] = useState("");
  // What this choice will do (AC-13a); null until the server has said, for exactly this choice and text.
  const [outlook, setOutlook] = useState<RejectionOutlook | null>(null);
  const [error, setError] = useState<string | null>(null);
  // The last check couldn't be read, so there's something to try again.
  const [failed, setFailed] = useState(false);
  const [sending, startSending] = useTransition();
  const asked = useRef(0);
  const typing = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => clearTimeout(typing.current), []);

  /** Forgets the last answer, and any still on its way. */
  function forget() {
    asked.current++;
    clearTimeout(typing.current);
    setOutlook(null);
    setFailed(false);
  }

  /** Asks what this choice will do; true when the server answered for it. */
  async function check(input: OutlookInput): Promise<boolean> {
    forget();
    const seq = asked.current;
    let answer: RejectionOutlook | null;
    try {
      answer = await outlookAction(roundId, input);
    } catch {
      answer = null;
    }
    if (seq !== asked.current) return false;
    if (answer === null) {
      setError(UNREAD);
      setFailed(true);
    } else setError(null);
    setOutlook(answer);
    return answer !== null;
  }

  const trimmed = () => text.trim() || null;

  function chooseCode(next: RejectionCode) {
    setCode(next);
    setOwned(null);
    setError(null);
    if (next === "has_it") forget();
    else void check({ code: next, ownedIdeaId: null, text: trimmed() });
  }

  function chooseOwned(id: string) {
    setOwned(id);
    setError(null);
    void check({ code: "has_it", ownedIdeaId: id, text: trimmed() });
  }

  // The answer was for the old text: forget it, and ask again once typing pauses.
  function type(next: string) {
    setText(next);
    setError(null);
    forget();
    if (!code || (code === "has_it" && !owned)) return;
    typing.current = setTimeout(() => void check({ code, ownedIdeaId: owned, text: next.trim() || null }), TYPING_PAUSE_MS);
  }

  function send() {
    if (!code || outlook === null) return;
    const form = new FormData();
    form.set("code", code);
    if (owned) form.set("owned", owned);
    form.set("text", text);
    form.set("expectMore", outlook.more ? "1" : "0");
    setError(null);
    startSending(async () => {
      let result: RejectResult;
      try {
        result = await rejectAction(roundId, form);
      } catch {
        setError(TRY_AGAIN);
        return;
      }
      if (result.ok) {
        setOpen(false);
        onDone(result.more, result.saved);
      } else if (result.error === "changed") {
        // The outlook moved since the sheet showed it: nothing was saved, so show it again.
        if (await check({ code, ownedIdeaId: owned, text: trimmed() })) setError("That changed. Check and send again.");
      } else setError(REJECT_ERRORS[result.error]);
    });
  }

  const ready = code !== null && (code !== "has_it" || owned !== null) && outlook !== null;

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <Button type="button" variant="link" className="self-start px-0" onClick={() => setOpen(true)}>
        None of these
      </Button>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Why not these?</DialogTitle>
          <DialogDescription>Tell us why none of these fit.</DialogDescription>
        </DialogHeader>
        <div className="flex flex-wrap gap-2">
          {CHIPS.map((c) => (
            <button
              key={c.code}
              type="button"
              disabled={sending}
              aria-pressed={code === c.code}
              onClick={() => chooseCode(c.code)}
              className={cn(
                "min-h-11 rounded-full border border-border px-4 text-[15px] font-semibold",
                code === c.code && "border-primary bg-accent text-accent-foreground ring-1 ring-primary",
              )}
            >
              {c.label}
            </button>
          ))}
        </div>
        {code === "has_it" && (
          <fieldset className="flex flex-col gap-1">
            <legend className="mb-1 text-[15px] font-semibold">Which one?</legend>
            {ideas.map((i) => (
              <label key={i.id} className="flex min-h-11 cursor-pointer items-center gap-3 rounded-lg px-1">
                <input
                  type="radio"
                  name="owned"
                  value={i.id}
                  checked={owned === i.id}
                  disabled={sending}
                  onChange={() => chooseOwned(i.id)}
                  className="size-5 flex-none accent-primary"
                />
                <span className="text-[15px] [overflow-wrap:anywhere]">{i.title}</span>
              </label>
            ))}
          </fieldset>
        )}
        <label className="flex flex-col gap-1.5">
          <span className="text-[15px] font-semibold">Anything else? (optional)</span>
          <textarea
            value={text}
            maxLength={FACT_VALUE_MAX}
            rows={3}
            disabled={sending}
            onChange={(e) => type(e.target.value)}
            className="min-h-20 w-full resize-y rounded-md border border-input bg-background px-3 py-2.5 text-base"
          />
        </label>
        {/* Always here, so a screen reader announces what appears in it. */}
        <p role="status" aria-label="What happens" className={cn("text-[13px] text-muted-foreground", outlook && "rounded-md bg-muted px-3 py-2")}>
          {outlook ? outlookWords(outlook) : ""}
        </p>
        {error && (
          <p role="alert" className="text-[13px] text-destructive">
            {error}
          </p>
        )}
        {failed && code && (
          <Button type="button" variant="outline" onClick={() => void check({ code, ownedIdeaId: owned, text: trimmed() })}>
            Try again
          </Button>
        )}
        <Button type="button" disabled={!ready || sending} onClick={send}>
          {!outlook || outlook.more ? "Find new ideas" : outlook.saves ? "Save the reason" : "Keep these ideas"}
        </Button>
        {outlook?.more && <p className="text-center text-[13px] text-muted-foreground">New ideas come by email, usually by tomorrow.</p>}
      </DialogContent>
    </Dialog>
  );
}

export function RoundScreen({
  view,
  rejectAction,
  setBudgetAction,
  outlookAction,
  arrivedAction,
  reactionsOpen,
  walletUrl = "/settings/paying",
  waysOut,
}: {
  view: RoundPageView;
  /** `rejectAction` */
  rejectAction: (roundId: string, form: FormData) => Promise<RejectResult>;
  /** `setBudgetAction` */
  setBudgetAction: (roundId: string, form: FormData) => Promise<BudgetResult>;
  /** `rejectionOutlookAction`: what this reason will do; null when it couldn't be read. */
  outlookAction: (roundId: string, input: OutlookInput) => Promise<RejectionOutlook | null>;
  /** `markArrived`; null while order tracking is switched off, which hides "Mark as arrived". */
  arrivedAction: ArrivedAction | null;
  /** Whether a delivered gift asks how it went: the switch is on and the occasion has come. */
  reactionsOpen: boolean;
  /** Where the Zinc balance is topped up: Zinc's own page, or Paying for gifts. */
  walletUrl?: string;
  /** `pickAgainAction` and `skipRoundAction`, for a failed gift's ways out; without them they're hidden. */
  waysOut?: {
    pick: (roundId: string, orderId: string) => Promise<PickAgainResult>;
    skip: (roundId: string, shownOrderIds: string[]) => Promise<SkipResult>;
  };
}) {
  const { round } = view;
  // Buy on "From their list", when the page wraps this in the Buy sheet (round-buy.tsx).
  const buy = useListBuySlot();
  const budget = round.budgetCents;
  // A missing account row reads as no allowance: the server refuses anything over the budget then.
  const pct = view.overBudgetPct ?? 0;
  const ordered = new Set(view.liveOrders.map((o) => o.ideaId));
  const failed = new Set(view.closedText === null ? view.failedOrders.map((o) => o.ideaId) : []);
  const canBuy = view.closedText === null && round.status === "awaiting_approval";

  const bought = [...view.liveOrders, ...view.storeCancelled];
  // List gifts first (decisions 36, 37), each group in rank order; rejected ideas are gone, and so
  // are the gifts already under "Your gifts", so nothing is listed twice (owner, 2026-11-23).
  const inGifts = new Set(bought.map((o) => o.ideaId));
  const shown = view.ideas.filter((i) => i.status !== "rejected" && !inGifts.has(i.id)).sort((a, b) => a.rank - b.rank);
  const listIdeas = shown.filter((i) => i.source === "list");
  const aiIdeas = shown.filter((i) => i.source !== "list");
  const order = [...listIdeas, ...aiIdeas];
  const pickable = (i: RoundPageIdea) => canBuy && i.status === "proposed" && blockedBecause(i, ordered, failed) === null;

  const [picked, setPicked] = useState<string[]>([]);
  const [overOk, setOverOk] = useState(false);
  // The tick that took the picks over the budget, waiting on the sheet, and what was okayed before it.
  const [pendingOver, setPendingOver] = useState<{ id: string; before: boolean } | null>(null);
  const [done, setDone] = useState<string | null>(null);

  const byId = new Map(order.map((i) => [i.id, i]));
  // Picks still on the screen and still pickable: a refresh after None of these, a claim or a
  // cut link can take a ticked idea away.
  const live = picked.filter((id) => {
    const i = byId.get(id);
    return i !== undefined && pickable(i);
  });
  const barFor = (ids: string[]) => picksBar(ids.map((id) => byId.get(id)!.totalCents), budget, pct);
  const inOrder = (ids: Set<string>) => order.filter((i) => ids.has(i.id)).map((i) => i.id);

  function toggle(id: string) {
    const now = new Set(live);
    if (now.has(id)) {
      now.delete(id);
      const next = inOrder(now);
      setPicked(next);
      if (barFor(next).fit === "within") setOverOk(false);
      return;
    }
    now.add(id);
    const next = inOrder(now);
    setPicked(next);
    const fit = barFor(next).fit;
    // Past the allowance an earlier "Yes, pick it" no longer counts: coming back asks again.
    if (fit === "dropped") setOverOk(false);
    if (fit === "over") {
      setPendingOver({ id, before: overOk });
      setOverOk(false);
    }
  }

  function keepWithin() {
    if (!pendingOver) return;
    setPicked((p) => p.filter((x) => x !== pendingOver.id));
    setOverOk(pendingOver.before);
    setPendingOver(null);
  }

  /** Picks that went over without a tick (a budget saved under them): ask about the last one. */
  function review() {
    const last = live[live.length - 1];
    if (last) setPendingOver({ id: last, before: false });
  }

  function pickAnyway() {
    setOverOk(true);
    setPendingOver(null);
  }

  const bar = barFor(live);
  const buyable = bar.count > 0 && bar.fit !== "dropped" && (bar.fit !== "over" || overOk) && pendingOver === null;
  const buyLabel = bar.count === 0 ? "Buy gifts" : bar.count === 1 ? "Buy 1 gift" : `Buy ${bar.count} gifts`;
  const buyHref = `/rounds/${round.id}/buy?ideas=${live.join(",")}${bar.fit === "over" ? "&over=1" : ""}`;
  const offered = order.filter((i) => i.status === "proposed" || i.status === "selected");

  const card = (i: RoundPageIdea) => (
    <IdeaCard
      key={i.id}
      idea={i}
      budgetCents={budget}
      note={blockedBecause(i, ordered, failed)}
      pickable={canBuy ? pickable(i) : null}
      checked={live.includes(i.id)}
      onToggle={() => toggle(i.id)}
    />
  );

  const ideaOf = new Map(view.ideas.map((i) => [i.id, i]));
  // A store cancel still to fix offers "Choose another gift" on its own row, so it isn't listed twice.
  const toFix = view.failedOrders.filter((o) => o.failureType !== "store_cancelled");
  const fixable = new Set(view.closedText === null ? view.failedOrders.map((o) => o.id) : []);

  const kind = view.hold?.kind;
  const holdHref =
    kind === "address" || kind === "change_address" || kind === "check_address"
      ? personAddressHref(round.personId, `/rounds/${round.id}`)
      : kind === "funds"
        ? walletUrl
        : kind === "setup"
          ? "/settings/paying"
          : null;

  const occasion = round.occasionKind ? OCCASION_NAMES[round.occasionKind as keyof typeof OCCASION_NAMES] : undefined;
  const subline = [
    occasion ? `${occasion} ${shortDate(round.occasionDate)}` : shortDate(round.occasionDate),
    budget !== null ? `Budget ${money(budget)}` : null,
    view.closedText === null ? `Choose by ${chooseBy(round.shipByDeadline)}` : null,
  ]
    .filter(Boolean)
    .join(" · ");

  return (
    <>
      <p className="-mt-4 text-[13px] text-muted-foreground">{subline}</p>
      {buy?.notice}

      {view.closedText !== null && (
        <p role="status" className="rounded-xl border border-border p-3 text-[15px] font-semibold">
          {view.closedText}
        </p>
      )}
      {done && (
        <p role="status" className="rounded-xl bg-accent p-3 text-[15px] text-accent-foreground">
          {done}
        </p>
      )}
      {!done && view.waiting === "looking" && (
        <p className="text-[15px] text-muted-foreground">Looking for new ideas. They&apos;ll come by email.</p>
      )}
      {!done && view.waiting === "told" && (
        <p className="text-[15px] text-muted-foreground">We haven&apos;t found ideas that fit yet. We emailed you about it.</p>
      )}
      {view.waiting === "address" && (
        <>
          <p className="text-[15px] text-muted-foreground">{`We need ${round.personName ? `${possessive(round.personName)}` : "their"} address before we can look for gifts.`}</p>
          <Button asChild variant="outline">
            <Link href={personAddressHref(round.personId, `/rounds/${round.id}`)}>Add address</Link>
          </Button>
        </>
      )}

      {bought.length > 0 && (
        <section className="flex flex-col gap-2" aria-labelledby="round-gifts">
          <h2 id="round-gifts" className="text-[17px] font-bold">
            Your gifts
          </h2>
          <ul className="flex flex-col gap-2">
            {bought.map((o) => (
              <GiftRow
                key={o.id}
                order={o}
                idea={ideaOf.get(o.ideaId)}
                roundId={round.id}
                occasionDate={round.occasionDate}
                today={round.today}
                hold={view.hold}
                holdHref={holdHref}
                fixHref={fixable.has(o.id) ? `/rounds/${round.id}/fix/${o.id}` : null}
                reactionHref={reactionsOpen && o.status === "delivered" ? `/rounds/${round.id}/reaction?gift=${o.id}` : null}
                arrivedAction={arrivedAction}
              />
            ))}
          </ul>
        </section>
      )}

      {toFix.length > 0 && (
        <section className="flex flex-col gap-2" aria-labelledby="round-problems">
          <h2 id="round-problems" className="text-[17px] font-bold">
            Needs a fix
          </h2>
          <ul className="flex flex-col gap-2">
            {toFix.map((o) => (
              <li key={o.id} className="flex items-center justify-between gap-3 rounded-xl border border-border p-3">
                <span className="flex min-w-0 flex-col gap-0.5">
                  <span className="text-[15px] font-semibold [overflow-wrap:anywhere]">{o.title}</span>
                  {/* A card buyer is told nothing was charged; a wallet buyer's row stays as it was. */}
                  {o.fundingMode === "connect" && <span className="text-[13px] text-muted-foreground">{failedOrderText(o)}</span>}
                </span>
                <Button asChild variant="outline" size="sm" className="flex-none">
                  <Link href={`/rounds/${round.id}/fix/${o.id}`}>Fix this</Link>
                </Button>
              </li>
            ))}
          </ul>
        </section>
      )}

      {/* A failed gift's ways out besides buying, worked out as its fix page does
          (failedGiftChoices), only while nothing in the round is held, being ordered or on its
          way. Remove this gift only when it's the one failed gift, so it's clear which one goes. */}
      {waysOut && view.closedText === null && view.failedOrders.length > 0 && view.liveOrders.length === 0 && (() => {
        const failed = view.failedOrders[0];
        const choices = failedGiftChoices(failed, view);
        return (
          <WaysOut
            roundId={round.id}
            orderId={failed.id}
            giftTitle={failed.title}
            failureType={failed.failureType}
            personName={round.personName}
            occasionKind={round.occasionKind}
            canPick={choices.canPick}
            canSkip={choices.canSkip}
            remove={view.failedOrders.length === 1 ? choices.remove : null}
            listHref={choices.listHref}
            pickAction={waysOut.pick}
            skipAction={waysOut.skip}
            shownOrderIds={view.failedOrders.map((o) => o.id)}
          />
        );
      })()}

      {canBuy && budget === null && <BudgetField roundId={round.id} action={setBudgetAction} />}

      {canBuy && view.restored !== null && order.length > 0 && (
        <p className="text-[15px] text-muted-foreground">{RESTORED_LINE[view.restored]}</p>
      )}

      {view.closedText === null && listIdeas.length > 0 && (
        <section className="flex flex-col gap-2" aria-labelledby="round-list">
          <h2 id="round-list" className="text-[17px] font-bold">
            On their list
          </h2>
          <ul className="flex flex-col gap-2">{listIdeas.map(card)}</ul>
        </section>
      )}
      {view.closedText === null && aiIdeas.length > 0 && (
        <section className="flex flex-col gap-2" aria-labelledby="round-ideas">
          <h2 id="round-ideas" className="text-[17px] font-bold">
            {listIdeas.length > 0 ? "More ideas" : "Ideas"}
          </h2>
          <ul className="flex flex-col gap-2">{aiIdeas.map(card)}</ul>
        </section>
      )}

      {view.closedText === null && view.buyYourself.length > 0 && (
        <section className="flex flex-col gap-2" aria-labelledby="round-yourself">
          <h2 id="round-yourself" className="text-[17px] font-bold">
            From their list
          </h2>
          <p className="text-[13px] text-muted-foreground">
            {view.buyYourself.some((i) => buy?.ids.includes(i.itemId))
              ? "Buy here, or at the store."
              : "Also on their list. Buy one on the store's site, then claim it so nobody doubles up."}
          </p>
          <ul className="flex flex-col gap-2">
            {view.buyYourself.map((item) => (
              <BuyYourselfRow key={item.itemId} item={item} buy={buy} />
            ))}
          </ul>
        </section>
      )}

      {canBuy && view.liveOrders.length === 0 && offered.length > 0 && !done && (
        <NoneOfThese
          roundId={round.id}
          ideas={offered}
          rejectAction={rejectAction}
          outlookAction={outlookAction}
          onDone={(more, saved) => {
            setPicked([]);
            setOverOk(false);
            setDone(more ? "Looking again. New ideas will come by email." : saved ? "Saved. These ideas are still here to buy." : "These ideas are still here to buy.");
          }}
        />
      )}

      {canBuy && order.some(pickable) && (
        <div className="sticky bottom-0 -mx-4 mt-auto flex flex-col gap-2 border-t border-border bg-background px-4 pb-[max(1rem,env(safe-area-inset-bottom))] pt-3 sm:static sm:mx-0 sm:border-0 sm:px-0">
          <p className="flex flex-col text-[15px] tabular-nums" aria-live="polite">
            <span className={cn(bar.fit !== "within" && "font-semibold text-warning")}>
              {bar.count === 0
                ? "Pick one or more"
                : `${bar.count} picked · ${money(bar.totalCents)}${budget !== null ? ` of ${money(budget)}` : ""}`}
            </span>
            {bar.fit === "dropped" && budget !== null && (
              <span className="text-[13px] text-destructive">{`Over the most you allowed (${money(overBudgetLimitCents(budget, pct))})`}</span>
            )}
          </p>
          {bar.fit === "over" && !overOk && pendingOver === null && (
            <Button type="button" variant="outline" size="sm" onClick={review}>
              Over budget: review
            </Button>
          )}
          {buyable ? (
            <Button asChild className="w-full">
              <Link href={buyHref}>{buyLabel}</Link>
            </Button>
          ) : (
            <Button type="button" disabled className="w-full">
              {buyLabel}
            </Button>
          )}
        </div>
      )}

      <OverBudgetSheet open={pendingOver !== null} totalCents={bar.totalCents} budgetCents={budget} onYes={pickAnyway} onKeep={keepWithin} />
    </>
  );
}
