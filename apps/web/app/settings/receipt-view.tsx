import Link from "next/link";
import { ChevronRight } from "lucide-react";
import { money } from "@/app/people/[id]/money";
import { CostLine, FeeInfo } from "@/app/rounds/card-ui";
import { Button } from "@/components/ui/button";
import type { CardPayment, FeeSheet } from "@/modules/concierge";
import { chargedText, paymentLine, receiptFee, refundedInFull } from "./payment-line";

/** "$13.33": a receipt always shows cents, so its lines line up. */
const cents = (c: number) => `$${(c / 100).toFixed(2)}`;

/**
 * One card order's receipt: the gift, who it's for, price, shipping and tax, the GiftsAF fee with
 * its (i) breakdown, the total charged, any refund, and a way to the gift's round. `fee` is today's
 * fee words and parts (null when this buyer no longer pays by card): the figures are the order's own.
 */
export function ReceiptView({ payment: p, date, fee }: { payment: CardPayment; date: string; fee: FeeSheet | null }) {
  const line = paymentLine(p);
  const placing = p.status === "placing" || p.status === "unconfirmed";
  // As settle_order works it out: never below zero.
  const feeCents = line.charged && p.chargedCents !== null && p.goodsCents !== null ? Math.max(0, p.chargedCents - p.goodsCents) : null;
  const refunded = refundedInFull(p);
  const sheet = fee && p.fees ? receiptFee(fee, p.fees) : null;
  return (
    <div className="flex flex-col gap-4">
      <p className="text-[15px] text-muted-foreground">{[p.personName && `For ${p.personName}`, date].filter(Boolean).join(" · ")}</p>
      <p role="status" className="self-start rounded-full bg-muted px-3 py-1 text-[13px] font-semibold">
        {line.status}
      </p>
      <ul aria-label="What it cost" className="flex flex-col gap-2 rounded-xl border border-border p-3.5 text-[15px]">
        {line.charged ? (
          <>
            {p.subtotalCents !== null && <CostLine label="Price" value={cents(p.subtotalCents)} />}
            {p.shippingCents !== null && <CostLine label="Shipping" value={cents(p.shippingCents)} />}
            {p.taxCents !== null && <CostLine label="Tax" value={cents(p.taxCents)} />}
            {feeCents !== null && (
              <CostLine
                label={fee?.label ?? "Fee"}
                value={cents(feeCents)}
                extra={
                  sheet && p.goodsCents !== null && p.chargedCents !== null ? (
                    <FeeInfo fee={sheet} gifts={1} goodsCents={p.goodsCents} totalCents={p.chargedCents} capGoodsCents={null} maxChargeCents={null} />
                  ) : undefined
                }
              />
            )}
            {p.chargedCents !== null ? (
              <CostLine label="Total charged" value={cents(p.chargedCents)} strong />
            ) : refunded ? null : (
              <>
                <CostLine label="Total charged" value={chargedText(p).replace("Up to", "up to")} strong />
                <li className="text-[13px] text-muted-foreground">The store hasn&apos;t confirmed the exact amount yet. It&apos;s never more than this.</li>
              </>
            )}
            {refunded && (
              <CostLine label="Refunded to your card" value={p.chargedCents !== null ? `−${cents(p.chargedCents)}` : "In full"} strong />
            )}
          </>
        ) : placing ? (
          <>
            <CostLine label="Held on your card" value={p.maxChargeCents !== null ? `up to ${money(p.maxChargeCents)}` : "—"} strong />
            <li className="text-[13px] text-muted-foreground">The store is confirming the order. Your card is charged what it costs, never more than this.</li>
          </>
        ) : (
          <>
            <CostLine label="Total charged" value="$0" strong />
            <li className="text-[13px] text-muted-foreground">
              {p.status === "held" ? "Nothing is charged until the gift is ordered." : "Nothing was charged to your card."}
            </li>
          </>
        )}
      </ul>
      <Button asChild variant="outline" className="w-full sm:w-auto sm:self-start">
        <Link href={`/rounds/${p.roundId}`}>
          See the gift
          <ChevronRight aria-hidden="true" />
        </Link>
      </Button>
    </div>
  );
}
