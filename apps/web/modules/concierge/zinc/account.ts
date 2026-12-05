import { z } from "zod";
import { call, type ZincHttp } from "./client";

/**
 * The spendable balance on the app's own Zinc account (T17), which pays for product lookups. The
 * daily health check warns when it runs low. Zinc calls the endpoint its wallet.
 */
export async function getAccountBalance(h: ZincHttp, key: string): Promise<{ balanceCents: number }> {
  const r = await call(h, "GET", "/wallet/me", z.object({ spendable_balance: z.number() }), { key });
  return { balanceCents: r.spendable_balance };
}
