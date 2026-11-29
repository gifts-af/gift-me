"use client";

import { createContext, useContext, type ReactNode } from "react";

// Buy on a shared list (T104): the share page fills this slot and the shared list reads it. The
// lists product never imports the concierge (T19), and a server page can't hand a client list a
// function, so the share page's own client component provides Buy through this context.

export type ListBuySlot = {
  /** Gifts that show Buy beside Claim. */
  ids: string[];
  /** The gift whose price is being checked. */
  pendingId: string | null;
  /** Buy was tapped; `claim` opens that gift's Claim box. */
  onBuy: (giftId: string, claim: () => void) => void;
  /** Gifts on the buyer's own orders, which read "Claimed by you · Ordered". */
  ordered: string[];
  /** The Buy page, shown in place of the list; null when closed. */
  overlay: ReactNode;
  /** A line above the list, after a buy. */
  notice: ReactNode;
};

export const ListBuySlotContext = createContext<ListBuySlot | null>(null);

export function useListBuySlot(): ListBuySlot | null {
  return useContext(ListBuySlotContext);
}
