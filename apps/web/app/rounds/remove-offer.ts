import type { RoundPageIdea, RoundPageOrder } from "@/modules/concierge";

// Kept out of ways-out.tsx (a client module) so the fix page, a server component, can call it.

/**
 * Remove this gift (T104): `company` when another gift of the round is still in play (any
 * failed gift, round-screen picks included; `others` counts them); `hand_back` when it's the only
 * idea of a round a list buy made, which drop_failed_order hands back to the occasion's normal
 * round; `choosing` when a list buy is the only gift of a round with other ideas, which goes back
 * to choosing. Null otherwise: any other round's only gift has "Pick a different gift".
 */
export type RemoveOffer = { kind: "company" | "hand_back" | "choosing"; others: number };

/** Whether this failed gift can be removed, by drop_failed_order's own rules. */
export function removeOffer(p: {
  order: RoundPageOrder;
  ideas: RoundPageIdea[];
  liveOrders: RoundPageOrder[];
  failedOrders: RoundPageOrder[];
  roundStatus: string;
}): RemoveOffer | null {
  if (p.roundStatus !== "needs_attention") return null;
  const others = p.liveOrders.length + p.failedOrders.filter((o) => o.id !== p.order.id).length;
  if (others > 0) return { kind: "company", others };
  if (!p.order.listBuy) return null;
  return { kind: p.ideas.every((i) => i.id === p.order.ideaId) ? "hand_back" : "choosing", others: 0 };
}
