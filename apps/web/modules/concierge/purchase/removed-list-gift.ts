import { errorFields, logEvent } from "@/lib/log";
import { isRemovedProductCode } from "../zinc/card-codes";
import type { DbDeps } from "../zinc/types";

/**
 * After orders failed: when Zinc's code says the store removed the product (isRemovedProductCode),
 * each order's list gift, if it was one, is marked unavailable on its list through the lists
 * product's own function, lists.mark_item_unavailable (T128, T19: the concierge never writes lists
 * tables), so the next buyer isn't sent to the same failure. The order's failure is already
 * settled by then; this never throws, so it can't undo or delay that. An AI idea or a saved gift
 * has no list gift and is left alone. Marking twice keeps the first mark.
 */
export async function markRemovedListGifts(
  deps: Pick<DbDeps, "db">,
  orders: { orderId: string; userId: string }[],
  code: string | undefined,
): Promise<void> {
  if (!isRemovedProductCode(code)) return;
  for (const { orderId, userId } of orders) {
    const ids = { user_id: userId, order_id: orderId };
    try {
      const { data, error } = await deps.db.schema("concierge").from("orders").select("gift_ideas(list_item_id)").eq("id", orderId).maybeSingle();
      if (error) throw error;
      const itemId = data?.gift_ideas?.list_item_id ?? null;
      if (itemId === null) continue;
      const marked = await deps.db.schema("lists").rpc("mark_item_unavailable", { p_item_id: itemId });
      if (marked.error) throw marked.error;
      // marked, already (marked before), not_found (removed from the list since) or off (list_gift_unavailable_enabled).
      logEvent("lists.item_unavailable", { ...ids, item_id: itemId, code, result: marked.data });
    } catch (e) {
      // The gift stays buyable; a later failure tries again.
      logEvent("lists.item_unavailable_failed", { ...ids, code, ...errorFields(e) });
    }
  }
}
