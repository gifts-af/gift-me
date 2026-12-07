import { unstable_rethrow } from "next/navigation";
import { errorFields, logEvent } from "@/lib/log";
import type { ShownIdea } from "@/modules/concierge";
import { directBuyFor, type DirectBuyReads } from "@/app/_buy/direct-gate";
import type { BuyGift } from "@/app/_buy/sheet";

// Which gifts on the Gift ideas screen show Buy. A list gift among the ideas is bought as a list
// buy (T104, T111), by the same rule as everywhere else: the buyer can buy (listBuyOpen), and
// the gift is still on the list they see, has a store link (no Buy without one, owner decision D)
// that the store still sells (T128),
// isn't claimed by someone else and isn't on one of their live orders. The page passes the reads
// in. An AI idea is bought straight, the direct buy (app/_buy/direct-gate.ts), by its own id. None
// looks a price up: that waits for a tap on Buy (T80).

/** A gift on the person's linked list as the buyer sees it now (lists.person_list). */
export type IdeasListGift = { id: string; product_url?: string | null; unavailable_at?: string | null; claimed: boolean; claimed_by_me: boolean };

export type IdeasBuyReads = {
  /** Every switch on, paid features, and a card buyer with a card. */
  open: (userId: string) => Promise<boolean>;
  /** Which of these list gifts are on one of the buyer's live orders. */
  ordered: (userId: string, itemIds: string[]) => Promise<string[]>;
  /** The person's linked list, or null when it's no longer shared. */
  list: (personId: string) => Promise<IdeasListGift[] | null>;
  /** The direct buy's reads, for AI ideas. */
  direct: DirectBuyReads;
};

/** The gifts the Buy sheet knows (a list gift's id, or an AI idea's), those that show Buy, and those already ordered. */
export type IdeasBuy = { gifts: BuyGift[]; buyable: string[]; ordered: string[] };

/**
 * Null when nothing on the screen can show Buy. `userId` comes from the session. A read that
 * fails shows the screen as it was before Buy, rather than breaking it.
 */
export async function ideasBuyFor(ideas: ShownIdea[], personId: string, userId: string | null, reads: IdeasBuyReads): Promise<IdeasBuy | null> {
  const ai = ideas
    .filter((i) => i.source === "generated")
    .map((i) => ({ id: i.id, name: i.title, imageUrl: i.imageUrl, productUrl: i.productUrl, productId: i.retailerProductId }));
  const [list, direct] = await Promise.all([listBuyFor(ideas, personId, userId, reads), directBuyFor("idea", ai, personId, userId, reads.direct)]);
  if (!list) return direct;
  if (!direct) return list;
  return { gifts: [...list.gifts, ...direct.gifts], buyable: [...list.buyable, ...direct.buyable], ordered: [...list.ordered, ...direct.ordered] };
}

/** The list gifts among the ideas, bought as list buys. */
async function listBuyFor(ideas: ShownIdea[], personId: string, userId: string | null, reads: IdeasBuyReads): Promise<IdeasBuy | null> {
  const fromList = ideas.filter((i) => i.source === "list" && i.listItemId !== null);
  if (!userId || fromList.length === 0) return null;
  try {
    return await read(fromList, personId, userId, reads);
  } catch (error) {
    unstable_rethrow(error); // Next's end-of-prerender signal isn't a failure (ALL-87).
    logEvent("list_buy.gate_failed", { user_id: userId, person_id: personId, entry: "ideas", ...errorFields(error) });
    return null;
  }
}

async function read(fromList: ShownIdea[], personId: string, userId: string, reads: IdeasBuyReads): Promise<IdeasBuy | null> {
  if (!(await reads.open(userId))) return null;
  // One idea per list gift: the first, as the screen lists them.
  const ideaOf = new Map<string, ShownIdea>();
  for (const i of fromList) if (!ideaOf.has(i.listItemId as string)) ideaOf.set(i.listItemId as string, i);
  const itemIds = [...ideaOf.keys()];
  const [ordered, list] = await Promise.all([reads.ordered(userId, itemIds), reads.list(personId)]);
  const onList = new Map((list ?? []).map((g) => [g.id, g]));
  const gifts: BuyGift[] = [];
  for (const [id, idea] of ideaOf) {
    const g = onList.get(id);
    // Not one the store no longer sells (T128).
    if (!g?.product_url || g.unavailable_at || (g.claimed && !g.claimed_by_me) || ordered.includes(id)) continue;
    gifts.push({ id, name: idea.title, imageUrl: idea.imageUrl, productUrl: g.product_url });
  }
  if (gifts.length === 0 && ordered.length === 0) return null;
  return { gifts, buyable: gifts.map((g) => g.id), ordered };
}
