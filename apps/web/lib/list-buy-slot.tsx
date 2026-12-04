"use client";

import { createContext, useContext, type ReactNode } from "react";

// Buy on a shared list (T104): the Buy sheet (app/_buy/sheet.tsx), a client component the share
// page wraps the list in, fills this slot and the shared list reads it. Buy's state (the gift
// being checked, the Buy page shown in place of the list, the line after a buy) lives in that
// client component, and the list
// needs callbacks into it. That component can't render SharedList itself: the lists product's
// index.ts also exports server-only code, and the product boundary allows no other import path
// (T19). So the server page renders SharedList as its child, and the two meet here. The lists
// product never imports the concierge.

export type ListBuySlot = {
  /** Gifts that show Buy beside Claim. */
  ids: string[];
  /** The gift whose price is being checked. */
  pendingId: string | null;
  /**
   * Buy was tapped; `claim` opens that gift's Claim box, on a page that has one. `from` is "box"
   * when tapped in the list's "Going to buy it?" box, for the events; otherwise the page's own.
   */
  onBuy: (giftId: string, claim?: () => void, from?: "box") => void;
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
