import { errorFields, logEvent } from "@/lib/log";
import { isRemovedProductCode } from "../zinc/card-codes";
import type { DbDeps } from "../zinc/types";

/**
 * After an order failed: when Zinc's code says the store removed the product
 * (isRemovedProductCode), the order's list gift, if it was one, is marked unavailable on its list
 * through the lists product's own function, lists.mark_item_unavailable (T128, T19: the concierge
 * never writes lists tables), so the next buyer isn't sent to the same failure. The mark takes
 * the link the order was for, and marks nothing if the owner has given the gift another link
 * since. The order's failure is already settled by then; this never throws, so it can't undo or
 * delay that. An AI idea or a saved gift has no list gift and is left alone.
 */
export async function markRemovedListGift(deps: Pick<DbDeps, "db">, order: { orderId: string; userId: string }, code: string | undefined): Promise<void> {
  if (!isRemovedProductCode(code)) return;
  const ids = { user_id: order.userId, order_id: order.orderId };
  try {
    const { data, error } = await deps.db.schema("concierge").from("orders").select("gift_ideas(list_item_id, product_url)").eq("id", order.orderId).maybeSingle();
    if (error) throw error;
    const idea = data?.gift_ideas ?? null;
    if (!idea?.list_item_id || !idea.product_url) return;
    const marked = await deps.db.schema("lists").rpc("mark_item_unavailable", { p_item_id: idea.list_item_id, p_product_url: idea.product_url });
    if (marked.error) throw marked.error;
    // marked; already (marked before); changed (the gift has another link now); not_found (removed
    // from the list since); off (list_gift_unavailable_enabled).
    logEvent("lists.item_unavailable", { ...ids, item_id: idea.list_item_id, code, result: marked.data });
  } catch (e) {
    // The gift stays buyable; a later failure tries again.
    logEvent("lists.item_unavailable_failed", { ...ids, code, ...errorFields(e) });
  }
}
