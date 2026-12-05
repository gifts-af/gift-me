"use client";

import { useState } from "react";
import { CreditCard } from "lucide-react";
import { topUpFeeLabel } from "@gifts-af/core";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { FEE_PAYS_FOR } from "@/lib/fee-wording";
import { cn } from "@/lib/utils";
import type { FeeSheet } from "@/modules/concierge";
import { useStartCard, type StartCardResult } from "@/components/concierge/start-card";

export type { StartCardResult };

// The pieces a card buyer sees on the buy, fix and Settings pages (mock-ups
// design/mockups/ALL-98-card-payments.html, approved 2026-11-27): Add a card, the saved card,
// the money notice, the phone field, and the GiftsAF fee's (i) breakdown.
// Adding a card leaves for Stripe's own page and comes back; it never buys anything.

/**
 * What the page says after coming back from Stripe's page (the return route's `card=`). Only the
 * page a visit lands on shows it: "cancelled" on the gift it started from, the rest on Settings.
 */
export const CARD_RETURN_WORDS: Record<string, string> = {
  cancelled: "No card was saved. Nothing was bought.",
  used: "That card page was already used. If you added a card, it's saved below.",
  not_yours: "That card page wasn't yours, so no card was saved.",
  unavailable: "Adding a card isn't switched on here. No card was saved.",
  error: "Something went wrong saving your card. Check below before trying again.",
};

/** The `card=` notice for a page, or nothing for a value it doesn't know. */
export function CardReturnNotice({ status }: { status: string | null | undefined }) {
  const text = status ? CARD_RETURN_WORDS[status] : undefined;
  if (!text) return null;
  return (
    <p role="status" className="rounded-xl border border-border p-3 text-[15px]">
      {text}
    </p>
  );
}


/** "Add a card", with what it does underneath. No phone here: the Buy page asks for one. */
export function AddCard({
  start,
  variant = "default",
  children,
}: {
  start: () => Promise<StartCardResult>;
  variant?: "default" | "outline";
  /** The line under the button. */
  children?: React.ReactNode;
}) {
  const { error, pending, go } = useStartCard(start);
  return (
    <>
      <Button type="button" variant={variant} className="w-full" disabled={pending} aria-busy={pending} onClick={go}>
        <CreditCard aria-hidden="true" />
        Add a card
      </Button>
      {error && (
        <p role="alert" className="text-[13px] text-destructive">
          {error}
        </p>
      )}
      {children}
    </>
  );
}

/** The buyer's phone: Zinc needs one on every order. */
export function PhoneField({ value, onChange, hint, id = "card-phone" }: { value: string; onChange: (v: string) => void; hint: string; id?: string }) {
  return (
    <div className="flex flex-col gap-1">
      <Label htmlFor={id} className="text-[15px] font-semibold">
        Your phone
      </Label>
      <span id={`${id}-hint`} className="text-[13px] text-muted-foreground">
        {hint}
      </span>
      <Input
        id={id}
        type="tel"
        inputMode="tel"
        autoComplete="tel"
        placeholder="(555) 234-5678"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        aria-describedby={`${id}-hint`}
        className="num"
      />
    </div>
  );
}

/** "Saved card", with Change, which opens Stripe's page again to replace it. */
export function SavedCard({ start, sub }: { start: () => Promise<StartCardResult>; sub?: string }) {
  const { error, pending, go } = useStartCard(start);
  return (
    <div className="flex flex-col gap-1 rounded-xl border border-border p-3">
      <div className="flex items-center gap-2.5 text-[15px]">
        <span aria-hidden="true" className="flex size-[22px] flex-none items-center justify-center rounded-full bg-accent text-[13px] font-bold text-accent-foreground">
          ✓
        </span>
        <span className="flex min-w-0 flex-col">
          <b>Saved card</b>
          {sub && <span className="text-[13px] text-muted-foreground">{sub}</span>}
        </span>
        <button
          type="button"
          disabled={pending}
          aria-busy={pending}
          onClick={go}
          aria-label="Change card"
          className="ml-auto inline-flex min-h-11 items-center text-[14px] font-semibold text-primary underline underline-offset-[3px] disabled:opacity-45"
        >
          Change
        </button>
      </div>
      {error && (
        <p role="alert" className="text-[13px] text-destructive">
          {error}
        </p>
      )}
    </div>
  );
}

/** The money notice by a card buyer's Buy button (decision 53): no Zinc, no balance. */
export function CardMoneyNotice({ feeLabel }: { feeLabel: string }) {
  return (
    <div role="note" className="flex flex-col gap-1 rounded-lg bg-warning-soft px-2.5 py-2 text-[13px] text-warning">
      <span>{`Each gift costs its price plus the ${feeLabel}, charged to your card.`}</span>
      <span>This is a real purchase and can&apos;t be undone once placed.</span>
    </div>
  );
}

/** "$1.00", "$0.65": the breakdown always shows cents, so its parts line up. */
function cents(c: number): string {
  return `$${(c / 100).toFixed(2)}`;
}

export type FeeFigures = {
  fee: FeeSheet;
  /** How many gifts the figures are for. */
  gifts: number;
  /** Price, shipping and tax, all gifts together. */
  goodsCents: number;
  /** The whole charge at today's price, all gifts together. */
  totalCents: number;
  /** The goods caps together and the most the card can be charged, when known. */
  capGoodsCents: number | null;
  maxChargeCents: number | null;
};

/** The GiftsAF fee line's (i) button and its breakdown: a sheet on a phone, a dialog on a computer. */
export function FeeInfo(f: FeeFigures) {
  const [open, setOpen] = useState(false);
  const n = f.gifts;
  const fixed = (f.fee.zincFeeCents + f.fee.aiCents + f.fee.runningCents) * n;
  const feeTotal = f.totalCents - f.goodsCents;
  const cardFee = feeTotal - fixed;
  const times = (c: number) => (n === 1 ? cents(c) : `${n} × ${cents(c)}`);
  const atCap =
    f.capGoodsCents !== null && f.maxChargeCents !== null && f.maxChargeCents > f.totalCents
      ? { goods: f.capGoodsCents, cardFee: f.maxChargeCents - f.capGoodsCents - fixed, max: f.maxChargeCents }
      : null;
  const rows: { name: string; why: string; value: string }[] = [
    { name: "Ordering", why: "Paid to the ordering service that buys it from the store. GiftsAF keeps none of it.", value: times(f.fee.zincFeeCents) },
    { name: "AI suggestions", why: "the AI that finds ideas and the store lookups that price them, including ones nobody picked, our estimate per gift", value: times(f.fee.aiCents) },
    { name: "Hosting", why: "the infrastructure that runs the app, our estimate per gift", value: times(f.fee.runningCents) },
    {
      name: "Card fee",
      why: `what the card company charges: ${topUpFeeLabel(f.fee.cardFeeBps, f.fee.cardFeeFixedCents)} of ${n === 1 ? cents(f.totalCents) : "each charge"}`,
      value: cents(cardFee),
    },
  ];
  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        aria-label={`What's in the ${f.fee.label}`}
        className="ml-1 inline-flex size-11 -my-3 items-center justify-center align-middle"
      >
        <span
          aria-hidden="true"
          className="inline-flex size-[22px] items-center justify-center rounded-full border-[1.5px] border-primary font-serif text-[12px] font-bold italic leading-none text-primary"
        >
          i
        </span>
      </button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="max-h-[90dvh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle className="flex w-full justify-between gap-3">
              <span>{f.fee.label}</span>
              <span className="tabular-nums">{cents(feeTotal)}</span>
            </DialogTitle>
            <DialogDescription asChild>
              <span className="self-start rounded-full bg-accent px-2.5 py-0.5 text-[12px] font-semibold text-accent-foreground">{f.fee.pricingNote}</span>
            </DialogDescription>
          </DialogHeader>
          <table className="w-full border-collapse text-[15px]">
            <tbody>
              {rows.map((r) => (
                <tr key={r.name} className="border-t border-border">
                  <td className="py-2 align-top">
                    {r.name}
                    <span className="block text-[13px] text-muted-foreground">{r.why}</span>
                  </td>
                  <td className="whitespace-nowrap py-2 pl-2 text-right align-top tabular-nums">{r.value}</td>
                </tr>
              ))}
              <tr className="border-t border-border font-bold">
                <td className="py-2">{f.fee.label}</td>
                <td className="py-2 pl-2 text-right tabular-nums">{cents(feeTotal)}</td>
              </tr>
            </tbody>
          </table>
          {atCap && (
            <p className="text-[13px] text-muted-foreground">
              <b className="text-foreground">If the price goes up</b>
              {` before we order (up to ${cents(atCap.goods)}), the card fee goes up with it, to at most ${cents(atCap.cardFee)}. We'll never charge more than ${cents(atCap.max)}.`}
            </p>
          )}
          <p className="text-[13px] text-muted-foreground">{FEE_PAYS_FOR}</p>
          <Button type="button" variant="outline" onClick={() => setOpen(false)}>
            Done
          </Button>
        </DialogContent>
      </Dialog>
    </>
  );
}

/**
 * The one small line under a card buyer's Total, in the cost list: the most we'll charge if the
 * store's price moves before we order (the cap, capsForPayer). `store` is the store's name when
 * every gift is from one. Nothing when the cap is the Total itself (no budget, or a confirmed
 * over-budget round, where a gift may not cost more than shown): the Total already says it.
 */
export function CapLine({ store, maxCents, totalCents }: { store: string | null; maxCents: number; totalCents: number }) {
  if (maxCents <= totalCents) return null;
  return (
    <li className="text-[13px] text-muted-foreground">
      {`If ${store ? `${store}'s` : "the store's"} price changes before we order, we'll never charge more than ${cents(maxCents)}.`}
    </li>
  );
}

/** One line of the cost box, as the confirm page draws it. */
export function CostLine({ label, value, strong, extra }: { label: string; value: string; strong?: boolean; extra?: React.ReactNode }) {
  return (
    <li className="flex items-center justify-between gap-2">
      <span className={cn(strong ? "font-semibold" : "text-muted-foreground")}>
        {label}
        {extra}
      </span>
      <span className={cn("tabular-nums", strong && "font-semibold")}>{value}</span>
    </li>
  );
}

/** "Buying is paused": paying by card is switched off (connect_enabled), so nothing to add or buy. */
export function BuyingPaused() {
  return (
    <div role="status" className="flex flex-col gap-0.5 rounded-xl border border-border p-3 text-[15px]">
      <b>Buying is paused</b>
      <span>We can&apos;t buy gifts right now. Nothing was bought. We&apos;ll email you when it&apos;s back on.</span>
    </div>
  );
}

