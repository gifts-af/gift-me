"use client";

import { useState, useTransition, type ReactNode } from "react";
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
import { outcomeWords } from "@/app/rounds/outcome";
import { personAddressHref } from "@/app/rounds/ship-to";
import type { ListBuyView } from "@/modules/concierge";
import type { SharedGift } from "@/modules/lists";
import type { BuyDone, BuyOpened, BuyRefused } from "./buy-actions";

// Buy on a shared list, and the Buy page in place over it (T104; mock-ups
// design/mockups/ALL-196-buy-from-list.html, owner-approved 2026-11-29). Buy is a button: its tap
// runs a counted price check (checkAction), so nothing a prefetch loads can spend one (T80). The
// For picker switches occasions here, from the budget line the first view carries for each, with
// no server call. Nothing is bought until Buy now (buyAction). The words for every refusal come
// from the server, which knows the person's name and the occasion.

type Check = (token: string, itemId: string, occasionId?: string) => Promise<BuyOpened | BuyRefused>;
type Buy = (form: FormData) => Promise<BuyDone | BuyRefused>;

export type ListBuyProps = {
  token: string;
  /** The person this list is linked to for the buyer: the gift is bought for them. */
  personId: string;
  personName: string;
  /** The list's gifts, as the shared list shows them. */
  gifts: SharedGift[];
  /** Gifts that show Buy, and gifts already on the buyer's orders (list-buy-gate.ts). */
  buyable: string[];
  ordered: string[];
  checkAction: Check;
  buyAction: Buy;
  /** The shared list, which reads Buy from the slot this provides. */
  children: ReactNode;
};

type Screen =
  | { kind: "open"; gift: SharedGift; opened: BuyOpened; claim: () => void; wasCents: number | null; alert: string | null }
  | { kind: "refused"; gift: SharedGift; refused: BuyRefused; claim: () => void; afterBuy?: boolean };

/** "birthday", "Christmas": as the occasion reads mid-sentence. */
const word = (kind: OccasionKind) => (kind === "birthday" || kind === "anniversary" ? OCCASION_NAMES[kind].toLowerCase() : OCCASION_NAMES[kind]);

/** Buy now's refusals that come before its check is used: the page stays, to fix and try again. */
const STAY = new Set(["bad_phone", "no_phone", "gift_message_too_long"]);

const THROWN = "Something went wrong. Check Gifts in progress before trying again.";
const CHECK_FAILED = "We couldn't check the price just now. Try again in a few minutes.";

/** Buy on the shared list it wraps, its Buy page, and the line after a buy. */
export function ListBuy(p: ListBuyProps) {
  const router = useRouter();
  const [pendingId, setPendingId] = useState<string | null>(null);
  const [screen, setScreen] = useState<Screen | null>(null);
  const [bought, setBought] = useState<ReadonlySet<string>>(() => new Set());
  const [notice, setNotice] = useState<ReactNode>(null);
  const name = p.personName;

  async function check(gift: SharedGift, claim: () => void) {
    setPendingId(gift.id);
    setNotice(null);
    let r: BuyOpened | BuyRefused;
    try {
      r = await p.checkAction(p.token, gift.id);
    } catch {
      r = { ok: false, error: "unavailable", text: CHECK_FAILED };
    }
    setPendingId(null);
    setScreen(r.ok ? { kind: "open", gift, opened: r, claim, wasCents: null, alert: null } : { kind: "refused", gift, refused: r, claim });
    window.scrollTo?.(0, 0);
  }

  function done(gift: SharedGift, r: BuyDone) {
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
      setNotice(
        <p role="status" className="rounded-xl border border-border p-3 text-[15px]">
          {`${w.title}. ${w.body ?? ""} `}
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
      {`‹ ${possessive(name)} list`}
    </Button>
  );

  let overlay: ReactNode = null;
  if (screen?.kind === "open") {
    overlay = (
      <BuyView
        // Keyed by the gift, not the check: fresh figures after a refusal keep the buyer's choices.
        key={screen.gift.id}
        back={back}
        name={name}
        token={p.token}
        personId={p.personId}
        opened={screen.opened}
        wasCents={screen.wasCents}
        alert={screen.alert}
        buyAction={p.buyAction}
        onDone={(r) => done(screen.gift, r)}
        onRefused={(r) => {
          // Refused before the check was used: the same page, to fix and tap Buy now again.
          if (STAY.has(r.error)) {
            // No phone saved any more (cleared in another tab): ask for it here, or every retry refuses again.
            const opened = r.error === "no_phone" ? { ...screen.opened, view: { ...screen.opened.view, needsPhone: true } } : screen.opened;
            setScreen({ ...screen, opened, alert: r.text });
          } else if (r.opened) {
            const priced = r.error === "price_changed";
            setScreen({ ...screen, opened: r.opened, wasCents: priced ? screen.opened.view.quote.totalCents : null, alert: priced ? null : r.text });
          } else {
            setScreen({ kind: "refused", gift: screen.gift, refused: r, claim: screen.claim, afterBuy: true });
          }
        }}
      />
    );
  } else if (screen?.kind === "refused") {
    overlay = (
      <Refused
        back={back}
        name={name}
        gift={screen.gift}
        refused={screen.refused}
        personId={p.personId}
        token={p.token}
        onClose={close}
        onClaim={() => {
          close();
          screen.claim();
        }}
        onRetry={() => check(screen.gift, screen.claim)}
      />
    );
  }

  const slot: ListBuySlot = {
    ids: p.buyable.filter((id) => !bought.has(id)),
    pendingId,
    onBuy: (giftId, claim) => {
      const gift = p.gifts.find((g) => g.id === giftId);
      if (gift) void check(gift, claim);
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

type BuyViewProps = {
  back: ReactNode;
  name: string;
  token: string;
  personId: string;
  opened: BuyOpened;
  /** The total shown before the price went up, for "Was". */
  wasCents: number | null;
  alert: string | null;
  buyAction: Buy;
  onDone: (r: BuyDone) => void;
  onRefused: (r: BuyRefused) => void;
};

/** The Buy page (AC-3, AC-4, AC-13): today's figures, For, Ships to, the gift note, the card, Buy now. */
function BuyView({ back, name, token, personId, opened, wasCents, alert, buyAction, onDone, onRefused }: BuyViewProps) {
  const v: ListBuyView = opened.view;
  const [occasionId, setOccasionId] = useState(v.occasionId);
  const [phone, setPhone] = useState("");
  const [shipTo, setShipTo] = useState<"recipient" | "buyer">(v.shipTo.recipient ? "recipient" : "buyer");
  const [noteOpen, setNoteOpen] = useState(false);
  const [note, setNote] = useState("");
  const [thrown, setThrown] = useState(false);
  const [pending, startTransition] = useTransition();

  const chosen = v.occasions.find((o) => o.occasionId === occasionId) ?? v.occasions[0];
  const blocked = chosen.blocked ? (opened.blockedText[chosen.occasionId] ?? null) : null;
  const over = chosen.overBudgetCents !== null;
  const total = money(v.quote.totalCents);
  const label = over ? `Buy anyway · ${total}` : wasCents !== null ? `Buy at ${total}` : `Buy now · ${total}`;
  const w = word(chosen.kind);
  const inTimeFor = chosen.kind === "birthday" || chosen.kind === "anniversary" ? `${possessive(name)} ${w}` : w;

  function buy() {
    const form = new FormData();
    form.set("token", token);
    form.set("itemId", v.gift.listItemId);
    form.set("occasionId", chosen.occasionId);
    form.set("checkId", v.checkId);
    // Only from this button, in its "Buy anyway" state (AC-13).
    if (over) form.set("over", "1");
    form.set("shipTo", shipTo);
    if (note.trim()) form.set("note", note);
    // Saved before the buy, as the round's Buy page saves it.
    if (v.needsPhone) form.set("phone", phone);
    setThrown(false);
    startTransition(async () => {
      let r: BuyDone | BuyRefused;
      try {
        r = await buyAction(form);
      } catch {
        setThrown(true);
        return;
      }
      if (r.ok) onDone(r);
      else onRefused(r);
    });
  }

  const place = (c: { city: string; state: string }) => `${c.city}, ${c.state}`;
  const row = "flex min-h-12 items-center justify-between gap-3 px-3 text-left text-[15px]";
  return (
    <>
      {back}
      <PageTitle>{wasCents !== null ? "The price went up" : `Buy this for ${name}?`}</PageTitle>
      <GiftBox
        title={v.gift.title}
        sub={`${v.gift.store} · ${wasCents !== null ? `For ${OCCASION_NAMES[chosen.kind]}` : v.gift.priced === "list" ? "Price from their list" : "From their list"}`}
        photo={v.gift.imageUrl}
        price={money(v.quote.priceCents)}
      />
      {alert && (
        <p role="alert" className="rounded-xl border border-border p-3 text-[15px] font-semibold">
          {alert}
        </p>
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
            <CostLine label="Price, shipping and tax" value={money(v.quote.goodsCents)} />
            <CostLine
              label={v.fee.label}
              value={money(v.quote.totalCents - v.quote.goodsCents)}
              extra={<FeeInfo fee={v.fee} gifts={1} goodsCents={v.quote.goodsCents} totalCents={v.quote.totalCents} capGoodsCents={null} maxChargeCents={v.neverMoreThanCents} />}
            />
            <CostLine label="Total" value={total} strong />
          </>
        )}
        <CapLine store={v.gift.store} maxCents={v.neverMoreThanCents} totalCents={v.quote.totalCents} />
      </ul>
      {wasCents !== null && <p className="text-[15px] text-muted-foreground">Nothing was bought and your card wasn&apos;t charged.</p>}

      {chosen.budget && (
        <p className={cn("text-[13px]", over ? "font-semibold text-warning" : "text-muted-foreground")}>
          {[
            `Your ${money(chosen.budget.budgetCents)} ${w} budget for ${name}`,
            chosen.budget.orderedCents > 0 ? `${money(chosen.budget.orderedCents)} already ordered` : null,
            over ? `${money(chosen.overBudgetCents!)} over with this one` : null,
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
            <div className="flex flex-col gap-1.5 p-3">
              <label htmlFor="list-buy-ship" className="text-[15px] text-muted-foreground">
                Ships to
              </label>
              <NativeSelect id="list-buy-ship" value={shipTo} onChange={(e) => setShipTo(e.target.value as "recipient" | "buyer")}>
                {v.shipTo.recipient && <option value="recipient">{`${name} · ${place(v.shipTo.recipient)}`}</option>}
                {v.shipTo.buyer && <option value="buyer">{`You · ${place(v.shipTo.buyer)}`}</option>}
              </NativeSelect>
            </div>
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
          <Button type="button" className="w-full" disabled={pending} aria-busy={pending} onClick={buy}>
            {label}
          </Button>
        </>
      )}
    </>
  );
}

type RefusedProps = {
  back: ReactNode;
  name: string;
  gift: SharedGift;
  refused: BuyRefused;
  personId: string;
  token: string;
  onClose: () => void;
  onClaim: () => void;
  onRetry: () => void;
};

/** Why it can't be bought (AC-5, AC-6, AC-15, AC-16, AC-17, refusals of Buy now), and the one thing to do next. */
function Refused({ back, name, gift, refused: r, personId, token, onClose, onClaim, onRetry }: RefusedProps) {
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
        {r.error === "no_address" && <span>We&apos;ll bring you back here after.</span>}
        {r.error === "unsupported" && <span>Buy it on their site, then claim it here so nobody else does.</span>}
      </p>
      {r.error === "needs_you" && r.roundId && (
        <Button asChild variant="outline">
          <Link href={`/rounds/${r.roundId}`}>Review the gift</Link>
        </Button>
      )}
      {r.error === "no_address" && (
        <Button asChild variant="outline">
          <Link href={personAddressHref(personId, `/share/${token}`)}>{`Add ${possessive(name)} address`}</Link>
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
          {!gift.claim && (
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
        {`Back to ${possessive(name)} list`}
      </Button>
    </>
  );
}
