"use client";

import type { ReactNode } from "react";
import { possessive, type OccasionKind } from "@gifts-af/core";
import { BuySheet } from "@/app/_buy/sheet";
import type { BuyDone, BuyEntry, BuyOpened, BuyRefused, BuyTarget } from "@/app/_buy/actions";
import { useListBuySlot } from "@/lib/list-buy-slot";
import { OCCASION_NAMES } from "@/lib/occasion-format";
import type { BuyYourself, RoundPageView } from "@/modules/concierge";

// Buy on the round screen's "From their list" (T104, T111): the list buy, for this round's
// occasion first. The Buy sheet checks that occasion and, when it can't take the gift, names it
// rather than switching to another silently. Nothing is looked up until Buy is tapped (T80).

/**
 * The rule every list gift's Buy follows: a link (owner decision D) the store still sells (T128),
 * nobody else's claim, not on one of the buyer's orders.
 */
export const roundBuyable = (i: BuyYourself) => i.productUrl !== null && !i.unavailable && !i.claimed && !i.onMyOrder;

/** "Mom's Christmas", "Mom's birthday": as the occasion reads mid-sentence. */
function occasionLabel(name: string, kind: string | null): string {
  const named = kind && kind in OCCASION_NAMES ? OCCASION_NAMES[kind as OccasionKind] : null;
  if (!named) return `${possessive(name)} gift`;
  return `${possessive(name)} ${kind === "birthday" || kind === "anniversary" ? named.toLowerCase() : named}`;
}

export function RoundBuy({
  view,
  checkAction,
  buyAction,
  children,
}: {
  view: RoundPageView;
  checkAction: (target: BuyTarget, occasionId: string | undefined, entry: BuyEntry) => Promise<BuyOpened | BuyRefused>;
  buyAction: (form: FormData) => Promise<BuyDone | BuyRefused>;
  /** The round screen, which reads Buy from the sheet's slot. */
  children: ReactNode;
}) {
  const { round } = view;
  const name = round.personName;
  if (!name) return <>{children}</>;
  // The sheet stays mounted whatever the server data says, so a buy's refresh (which can leave
  // nothing to Buy) keeps its "Ordered" line and the round screen's own state; only Buy goes.
  const open = view.listBuy.open && view.closedText === null;
  const buyable = open ? view.buyYourself.filter(roundBuyable).map((i) => i.itemId) : [];
  const label = occasionLabel(name, round.occasionKind);
  return (
    <BuySheet
      personId={round.personId}
      personName={name}
      gifts={view.buyYourself.map((i) => ({ id: i.itemId, name: i.name, imageUrl: i.imageUrl, productUrl: i.productUrl }))}
      buyable={buyable}
      ordered={view.buyYourself.filter((i) => i.onMyOrder).map((i) => i.itemId)}
      checkAction={checkAction}
      buyAction={buyAction}
      entry="round"
      backLabel={label}
      returnPath={`/rounds/${round.id}`}
      occasion={{ id: round.occasionId, label }}
      // "Buy it yourself" sits beside Buy, and the section asks the buyer to claim what they buy there.
      claimHere
    >
      <InPlace>{children}</InPlace>
    </BuySheet>
  );
}

/** The Buy page in place of the round screen, which stays mounted under it so it comes back as it was. */
function InPlace({ children }: { children: ReactNode }) {
  const overlay = useListBuySlot()?.overlay ?? null;
  return (
    <>
      {overlay}
      <div hidden={!!overlay} className={overlay ? undefined : "contents"}>
        {children}
      </div>
    </>
  );
}
