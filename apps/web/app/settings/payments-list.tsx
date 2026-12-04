import { ChevronRight } from "lucide-react";
import Link from "next/link";
import { cn } from "@/lib/utils";

// Settings > Paying for gifts > Payments: one row per card order, newest first. Each row opens
// its receipt. Rows come worded (payment-line.ts), so this only lays them out.

export type PaymentRowView = {
  id: string;
  date: string;
  title: string;
  personName: string | null;
  amount: string;
  status: string;
  charged: boolean;
};

/** `rows` null: the read failed. */
export function PaymentsList({ rows }: { rows: PaymentRowView[] | null }) {
  return (
    <section aria-labelledby="payments-heading" className="flex flex-col gap-2">
      <h2 id="payments-heading" className="text-[17px] font-semibold">
        Payments
      </h2>
      {rows === null ? (
        <p role="status" className="text-[15px] text-muted-foreground">
          We couldn&apos;t load your payments. Reload the page to try again.
        </p>
      ) : rows.length === 0 ? (
        <p className="rounded-xl border border-border p-3.5 text-[15px] text-muted-foreground">No payments yet. Gifts you buy with your card show here.</p>
      ) : (
        <ul className="divide-y divide-border rounded-xl border border-border">
          {rows.map((r) => (
            <li key={r.id}>
              <Link href={`/settings/paying/${r.id}`} className="flex min-h-14 items-center gap-3 px-3.5 py-2.5 hover:bg-muted/50">
                <span className="w-12 flex-none self-start pt-px text-[13px] text-muted-foreground tabular-nums">{r.date}</span>
                <span className="flex min-w-0 flex-1 flex-col">
                  <span className="truncate text-[15px] font-semibold">
                    {r.title}
                    {r.personName && <span className="font-normal text-muted-foreground">{` → ${r.personName}`}</span>}
                  </span>
                  <span className={cn("text-[13px]", r.charged ? "text-foreground" : "text-muted-foreground")}>{r.status}</span>
                </span>
                <span className={cn("flex-none text-right text-[15px] tabular-nums", r.charged ? "font-semibold" : "text-muted-foreground")}>{r.amount}</span>
                <ChevronRight className="size-5 flex-none text-muted-foreground" aria-hidden="true" />
              </Link>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
