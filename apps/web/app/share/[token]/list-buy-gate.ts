import { unstable_rethrow } from "next/navigation";
import { errorFields, logEvent } from "@/lib/log";
import type { SharedListData } from "@/modules/lists";

// Who sees Buy on a shared list (T104, T111 B, AC-1, AC-2) and which gifts read "Claimed by you ·
// Ordered" (AC-14a). The page passes the two concierge reads in (listBuyOpen and
// orderedListItems), so the lists module never imports the concierge (T19). Neither looks a
// price up: that waits for a tap on Buy (T80).

export type ListBuyReads = {
  /** Every switch on, paid features, and a card buyer with a card. No phone needed: the Buy page asks for it. */
  open: (userId: string) => Promise<boolean>;
  /** Which of these gifts are on one of the buyer's live orders. */
  ordered: (userId: string, itemIds: string[]) => Promise<string[]>;
};

export type ListBuyFor = {
  /**
   * The linked person a buy is for, and the gifts that show Buy; null when none do. `personId` is
   * null on a list not linked to one of the buyer's people: Buy shows and says to add them (T111 B).
   */
  buy: { personId: string | null; ids: string[] } | null;
  ordered: string[];
};

/**
 * `userId` comes from the session, never from the page. A read that fails shows the list as it
 * was before Buy, rather than breaking the whole page.
 */
export async function listBuyFor(list: SharedListData, userId: string | null, reads: ListBuyReads): Promise<ListBuyFor> {
  if (!userId || !list.viewer.signedIn || list.isOwner) return { buy: null, ordered: [] };
  try {
    return await read(list, userId, reads);
  } catch (error) {
    unstable_rethrow(error); // Next's end-of-prerender signal isn't a failure (ALL-87).
    logEvent("list_buy.gate_failed", { user_id: userId, ...errorFields(error) });
    return { buy: null, ordered: [] };
  }
}

async function read(list: SharedListData, userId: string, reads: ListBuyReads): Promise<ListBuyFor> {
  // Only the viewer's own claims can be on their orders: an order takes over the claim.
  const mine = list.items.filter((g) => g.claim?.mine).map((g) => g.id);
  const ordered = mine.length > 0 ? await reads.ordered(userId, mine) : [];
  // Unlinked, Buy can only point to the add card above the list, so none when that card is off.
  if (!list.linkedPerson && !list.cardEnabled) return { buy: null, ordered };
  if (!(await reads.open(userId))) return { buy: null, ordered };
  // Not a gift the store no longer sells (T128).
  const ids = list.items.filter((g) => g.productUrl && !g.unavailable && (!g.claim || g.claim.mine) && !ordered.includes(g.id)).map((g) => g.id);
  return { buy: { personId: list.linkedPerson?.id ?? null, ids }, ordered };
}
