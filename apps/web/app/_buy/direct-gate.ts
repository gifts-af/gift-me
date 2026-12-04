import { unstable_rethrow } from "next/navigation";
import { errorFields, logEvent } from "@/lib/log";
import type { GiftOnPage } from "@/modules/concierge";
import type { BuyGift } from "./sheet";

// Which AI ideas (Gift ideas) and saved gifts (Saved gifts) show Buy, the direct buy (T111): the
// buyer can buy and the direct buy is on (directBuyOpen), the gift has a store link (no link, no
// Buy, owner decision D), and its product isn't on one of the buyer's orders for this person
// that's still on its way, which reads "Ordered" (AC-10). The pages pass the reads in. None looks
// a price up: that waits for a tap on Buy (T80).

/** An AI idea or a saved gift as the page shows it; `productId` when it was saved with one (an ASIN). */
export type DirectGift = { id: string; name: string; imageUrl: string | null; productUrl: string | null; productId: string | null };

export type DirectBuyReads = {
  /** directBuyOpen: every switch on, direct_buy_enabled included, and a card buyer with a card. */
  open: (userId: string) => Promise<boolean>;
  /** giftsOnOrder: which of these gifts are on one of the buyer's orders for this person, on its way. */
  onOrder: (userId: string, personId: string, gifts: GiftOnPage[]) => Promise<string[]>;
};

/** The gifts the Buy sheet knows, those that show Buy, and those already ordered. */
export type DirectBuy = { gifts: BuyGift[]; buyable: string[]; ordered: string[] };

/**
 * Null when none of these gifts can show Buy. `userId` comes from the session. A read that fails
 * shows the screen as it was before Buy, rather than breaking it.
 */
export async function directBuyFor(kind: "idea" | "saved", all: DirectGift[], personId: string, userId: string | null, reads: DirectBuyReads): Promise<DirectBuy | null> {
  const linked = all.filter((g): g is DirectGift & { productUrl: string } => g.productUrl !== null);
  if (!userId || linked.length === 0) return null;
  try {
    if (!(await reads.open(userId))) return null;
    const ordered = await reads.onOrder(
      userId,
      personId,
      linked.map((g) => ({ id: g.id, url: g.productUrl, productId: g.productId })),
    );
    const gifts = linked.filter((g) => !ordered.includes(g.id)).map((g) => ({ id: g.id, name: g.name, imageUrl: g.imageUrl, productUrl: g.productUrl, kind }));
    return { gifts, buyable: gifts.map((g) => g.id), ordered };
  } catch (error) {
    unstable_rethrow(error); // Next's end-of-prerender signal isn't a failure (ALL-87).
    logEvent("direct_buy.gate_failed", { user_id: userId, person_id: personId, entry: kind === "idea" ? "ideas" : "saved", ...errorFields(error) });
    return null;
  }
}
