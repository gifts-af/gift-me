"use client";

import { possessive } from "@gifts-af/core";
import { useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { OCCASION_NAMES } from "@/lib/occasion-format";
import type { DropBranch } from "@/modules/concierge";
import type { RemoveOffer } from "./failed-gift-choices";

// A failed gift's ways out besides buying, on the fix page and the round screen's "Needs a
// fix" (ALL-185). "Pick a different gift" drops it and goes back to choosing; "Remove this gift"
// drops only it, next to another gift or from a round a list buy made (T104); "Skip" closes the
// round for good. Remove and Skip ask first. All go to the round page, which then shows where
// things stand.

export type PickAgainResult =
  | { ok: true; branch?: DropBranch }
  | { ok: false; error: "not_found" | "busy" | "not_open" | "not_current" | "other_gifts" | "session" | "bad_form" };

/** "Jennifer" from "Jennifer Allen". */
export function firstName(name: string): string {
  return name.trim().split(/\s+/)[0] ?? name;
}

/** Remove this gift's helper line, also the confirm's body. */
export function removeHelper(offer: RemoveOffer, personName: string | null, occasionKind: string | null): string {
  const word = occasionWord(occasionKind);
  const whose = personName ? `${possessive(firstName(personName))}` : "their";
  if (offer.kind === "handed_back") {
    return `Nothing will be bought in its place. We'll look for ideas for ${whose} ${word ?? "gift"} as usual.`;
  }
  if (offer.kind === "choosing") {
    return `Nothing will be bought in its place. You can still pick from ${whose} other ${word ? `${word} ` : ""}ideas.`;
  }
  const gifts = `${word ? `${word} ` : ""}${offer.others > 1 ? "gifts aren't" : "gift isn't"}`;
  const subject = personName ? `${whose} other ${gifts}` : `Their other ${gifts}`;
  return `Nothing will be bought in its place. ${subject} affected.`;
}

export type SkipResult = { ok: true } | { ok: false; error: "not_found" | "busy" | "not_open" | "on_its_way" | "list_gift" | "session" | "bad_form" };

const CHANGED = "This gift can't be changed now. Reload to see what happened.";
const WORDS: Record<Extract<PickAgainResult | SkipResult, { ok: false }>["error"], string> = {
  busy: "This round is busy right now. Try again in a minute.",
  not_open: CHANGED,
  not_current: CHANGED,
  other_gifts: CHANGED,
  on_its_way: "A gift is already being bought, so we didn't skip. Reload to see it.",
  list_gift: "A gift bought from the list can't be skipped. Remove it instead.",
  not_found: "That didn't go through. Reload and try again.",
  session: "Your session ended. Sign in again.",
  bad_form: "That didn't go through. Reload and try again.",
};

// Birthdays and anniversaries read in lower case mid-sentence; the rest are names.
const LOWER = new Set(["birthday", "anniversary"]);

/** "birthday", "Christmas"; null when the kind can't be read. */
function occasionWord(occasionKind: string | null): string | null {
  const name = occasionKind ? OCCASION_NAMES[occasionKind as keyof typeof OCCASION_NAMES] : undefined;
  if (!name) return null;
  return LOWER.has(occasionKind!) ? name.toLowerCase() : name;
}

/** "Nora's birthday", "Nora's Christmas", or "their gift" when it can't say. */
export function occasionPhrase(personName: string | null, occasionKind: string | null): string {
  return `${personName ? `${possessive(personName)}` : "their"} ${occasionWord(occasionKind) ?? "gift"}`;
}

/**
 * The confirm's body. Every occasion kind comes round each year (an occasion is a month and day,
 * or a fixed holiday), and a skip ends only this year's round, so the next one starts as usual.
 */
export function skipBody(occasionKind: string | null): string {
  const word = occasionWord(occasionKind);
  return word
    ? `Nothing will be bought for this ${word} and we won't look for more ideas. Next year's starts as usual. You can't undo this.`
    : "Nothing will be bought and we won't look for more ideas. You can't undo this.";
}

// Failures where the gift itself was fine: dropping one puts it back on offer (drop_failed_order).
const STAYS_BUYABLE = new Set(["address_withdrawn", "address_rejected", "card_needed"]);

/** "Pick a different gift"'s helper line. */
export function pickHelper(giftTitle: string, personName: string | null, failureType: string | null): string {
  const gone = STAYS_BUYABLE.has(failureType ?? "") ? "" : " (it can't be bought again this time)";
  return `Drops the ${giftTitle}${gone} and lets you choose from ${personName ? `${possessive(personName)}` : "their"} other ideas, or ask for new ones.`;
}

export function WaysOut({
  roundId,
  orderId,
  giftTitle,
  failureType,
  personName,
  occasionKind,
  canPick,
  canSkip,
  pickAction,
  skipAction,
  shownOrderIds,
  remove = null,
  listHref = null,
}: {
  roundId: string;
  orderId: string;
  giftTitle: string;
  /** The failed order's failure_type: whether the gift stays buyable after a drop. */
  failureType: string | null;
  personName: string | null;
  occasionKind: string | null;
  /** Only when this failed gift is the round's only one still in play (drop_failed_order). */
  canPick: boolean;
  /** Only when no gift in the round is held, being ordered or on its way, so nothing will be bought. */
  canSkip: boolean;
  /** `pickAgainAction` */
  pickAction: (roundId: string, orderId: string) => Promise<PickAgainResult>;
  /** `skipRoundAction` */
  skipAction: (roundId: string, shownOrderIds: string[]) => Promise<SkipResult>;
  /** The failed gifts this page shows; skipping counts only these as told. */
  shownOrderIds: string[];
  /** Remove this gift (removeOffer); it posts `pickAction`, the same drop. */
  remove?: RemoveOffer | null;
  /** "See Jennifer's list", for a failed list buy (T104). */
  listHref?: string | null;
}) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [asking, setAsking] = useState(false);
  const [removing, setRemoving] = useState(false);
  const occasion = occasionPhrase(personName, occasionKind);
  if (!canPick && !canSkip && !remove && !listHref) return null;
  const removeWords = remove ? removeHelper(remove, personName, occasionKind) : null;

  function run(call: () => Promise<PickAgainResult | SkipResult>) {
    setError(null);
    start(async () => {
      let r: PickAgainResult | SkipResult;
      try {
        r = await call();
      } catch {
        r = { ok: false, error: "bad_form" };
      }
      setAsking(false);
      setRemoving(false);
      if (!r.ok) {
        setError(WORDS[r.error]);
        return;
      }
      router.push(`/rounds/${roundId}`);
      router.refresh();
    });
  }

  return (
    <section className="flex flex-col gap-2" aria-label="Other choices">
      {listHref && (
        <Button asChild variant="outline" className="w-full">
          <Link href={listHref}>{personName ? `See ${possessive(firstName(personName))} list` : "See their list"}</Link>
        </Button>
      )}
      {remove && (
        <>
          <Button type="button" variant="outline" className="w-full" disabled={pending} onClick={() => setRemoving(true)}>
            Remove this gift
          </Button>
          <p className="text-[13px] text-muted-foreground">{removeWords}</p>
        </>
      )}
      {canPick && (
        <>
          <Button type="button" variant="outline" className="w-full" disabled={pending} aria-busy={pending} onClick={() => run(() => pickAction(roundId, orderId))}>
            Pick a different gift
          </Button>
          <p className="text-[13px] text-muted-foreground">{pickHelper(giftTitle, personName, failureType)}</p>
        </>
      )}
      {canSkip && (
        <button
          type="button"
          disabled={pending}
          onClick={() => setAsking(true)}
          className="inline-flex min-h-11 items-center self-start text-[15px] text-destructive underline underline-offset-[3px] disabled:opacity-50"
        >
          {`Skip ${occasion}`}
        </button>
      )}
      {error && (
        <p role="alert" className="text-[13px] text-destructive">
          {error}
        </p>
      )}
      <Dialog open={asking} onOpenChange={(o) => !pending && setAsking(o)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{`Skip ${occasion}?`}</DialogTitle>
            <DialogDescription>{skipBody(occasionKind)}</DialogDescription>
          </DialogHeader>
          <Button type="button" variant="destructive" disabled={pending} aria-busy={pending} onClick={() => run(() => skipAction(roundId, shownOrderIds))}>
            Skip it
          </Button>
          <Button type="button" variant="outline" disabled={pending} onClick={() => setAsking(false)}>
            Keep looking
          </Button>
        </DialogContent>
      </Dialog>
      <Dialog open={removing} onOpenChange={(o) => !pending && setRemoving(o)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{`Remove the ${giftTitle}?`}</DialogTitle>
            <DialogDescription>{removeWords}</DialogDescription>
          </DialogHeader>
          <Button type="button" variant="destructive" disabled={pending} aria-busy={pending} onClick={() => run(() => pickAction(roundId, orderId))}>
            Remove it
          </Button>
          <Button type="button" variant="outline" disabled={pending} onClick={() => setRemoving(false)}>
            Keep it
          </Button>
        </DialogContent>
      </Dialog>
    </section>
  );
}
