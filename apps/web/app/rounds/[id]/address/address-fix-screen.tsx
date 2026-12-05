"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import type { AddressSnapshot } from "@/modules/concierge";
import { AddressForm, type AddressValues } from "@/components/address/address-form";
import { money } from "@/app/people/[id]/money";

type Errors = Partial<Record<keyof AddressValues, string>>;
export type FixAddressResult = { ok: true; status?: string; rejectedAgain?: true } | { ok: false; error: string; fields?: Errors };

/** What each refusal says; a refusal not listed reads as "try again". */
const SAYS: Record<string, string> = {
  bad_address: "Check the highlighted fields.",
  same_address: "That's the address the store couldn't use. Check the street, apartment and ZIP.",
  busy: "Something else is happening with this gift. Give it a moment and try again.",
  session: "Sign in again to fix the address.",
  rejected: "The store couldn't ship to this address either. Check it and try again.",
  // Held for another reason that the page can't show (the store couldn't be reached): nothing was sent.
  held: "We couldn't order it just now. Nothing was charged. Try again in a minute.",
};
const MOVED_ON = new Set(["not_open", "not_current", "mixed", "on_hold", "not_allowed", "no_card", "zinc_off"]);
const TRY_AGAIN = "That didn't go through. Reload the page and try again.";

/** The fix page's form: the address the store rejected, corrected and ordered at once. */
export function AddressFixScreen({
  roundId,
  titles,
  shipTo,
  rejected,
  capCents,
  byCard,
  settingsSame,
  fixAction,
}: {
  roundId: string;
  titles: string;
  shipTo: "buyer" | "other";
  rejected: AddressSnapshot;
  capCents: number;
  byCard: boolean;
  settingsSame: boolean;
  fixAction: (form: FormData) => Promise<FixAddressResult>;
}) {
  const router = useRouter();
  const [notice, setNotice] = useState<"rejected" | "held" | null>(null);
  const start: AddressValues = {
    firstName: rejected.recipient_first_name,
    lastName: rejected.recipient_last_name,
    line1: rejected.address_line1,
    line2: rejected.address_line2 ?? "",
    city: rejected.city,
    state: rejected.state,
    zip: rejected.zip,
  };

  return (
    <div className="flex flex-col gap-4">
      <p className="text-[15px]">
        The store couldn&apos;t ship <span className="font-semibold">{titles}</span> to this address. Check it, fix what&apos;s wrong, and we&apos;ll
        order it straight away.
      </p>
      {notice && (
        <p role="alert" className="rounded-lg border border-destructive p-2.5 text-[14px]">
          {SAYS[notice]}
        </p>
      )}
      <p className="text-[14px]">
        <span className="text-muted-foreground">Ships to </span>
        <span className="font-semibold">{shipTo === "buyer" ? "You" : "Another address"}</span>
      </p>
      <AddressForm
        // A new rejected address (refreshed after another rejection) starts the form again.
        key={JSON.stringify(start)}
        start={start}
        submitLabel="Order with this address"
        save={async (form) => {
          const result = await fixAction(form);
          if (result.ok) {
            // Ordered or held again: the page re-reads what happened.
            setNotice(result.rejectedAgain ? "rejected" : result.status === "held" ? "held" : null);
            return { ok: true };
          }
          setNotice(null);
          // Sorted out meanwhile, or waiting on something else now: the page says which.
          if (MOVED_ON.has(result.error)) return { ok: true };
          return { ok: false, error: SAYS[result.error] ?? TRY_AGAIN, ...(result.fields ? { fields: result.fields } : {}) };
        }}
        onDone={() => router.refresh()}
        cancelLabel="Back to the gift"
        onCancel={() => router.push(`/rounds/${roundId}`)}
      />
      <p className="text-[13px] text-muted-foreground">
        Still never more than {money(capCents)}
        {byCard ? " on your card" : ""}. You haven&apos;t been charged.
      </p>
      {settingsSame && (
        <p className="text-[13px] text-muted-foreground">
          Your saved address in Settings is the one the store couldn&apos;t use.{" "}
          <Link href="/settings/address" className="font-semibold text-foreground underline underline-offset-2">
            Update it in Settings
          </Link>
        </p>
      )}
      <p className="text-[13px] text-muted-foreground">Rather not send it? Our email about this gift has a link to cancel it.</p>
    </div>
  );
}
