import type { RoundPageOrder, RoundPageView } from "@/modules/concierge";

// The ways out of a failed gift besides buying, worked out once for the fix page and the round
// screen. Kept out of ways-out.tsx (a client module) so the pages, server components, can call it.

/**
 * Remove this gift (T104): `company` when another gift of the round is still in play (any
 * failed gift, round-screen picks included; `others` counts them); `handed_back` when it's the only
 * idea of a round a list buy made, which drop_failed_order hands back to the occasion's normal
 * round; `choosing` when a list buy is the only gift of a round with other ideas, which goes back
 * to choosing.
 */
export type RemoveOffer = { kind: "company" | "handed_back" | "choosing"; others: number };

export type FailedGiftChoices = {
  /** "Pick a different gift": the round's only gift in play, and not a list buy. */
  canPick: boolean;
  /** "Skip": nothing held, being ordered or on its way, and no failed list buy on the round. */
  canSkip: boolean;
  remove: RemoveOffer | null;
  /** "See Jennifer's list", for a failed list buy of a gift on their list (not a direct buy). */
  listHref: string | null;
};

type View = Pick<RoundPageView, "ideas" | "liveOrders" | "failedOrders" | "inPlayOrderIds"> & {
  round: Pick<RoundPageView["round"], "status" | "personId">;
};

/**
 * By drop_failed_order's and skip_failed_round's own rules. A failed list buy is fixed only as
 * the same gift, removed or looked at on the list (owner decisions B, C): never Pick a different
 * gift, which on a round the list buy made would hand it back unasked, and never Skip, which would
 * close the occasion for the year.
 */
export function failedGiftChoices(order: RoundPageOrder, view: View): FailedGiftChoices {
  const attention = view.round.status === "needs_attention";
  // As drop_failed_order counts company: every other order but cancelled ones and resolved
  // failures, so a refunded gift counts.
  const others = view.inPlayOrderIds.filter((id) => id !== order.id).length;
  let remove: RemoveOffer | null = null;
  if (attention && others > 0) remove = { kind: "company", others };
  else if (attention && order.listBuy) remove = { kind: view.ideas.every((i) => i.id === order.ideaId) ? "handed_back" : "choosing", others: 0 };
  const canSkip = view.liveOrders.length === 0 && !view.failedOrders.some((o) => o.listBuy);
  const canPick = canSkip && attention && others === 0;
  // Only a gift from their list: a direct buy (an AI idea or saved gift, T111) is on no list.
  const fromList = view.ideas.find((i) => i.id === order.ideaId)?.source === "list";
  return { canPick, canSkip, remove, listHref: order.listBuy && fromList ? `/people/${view.round.personId}/list` : null };
}
