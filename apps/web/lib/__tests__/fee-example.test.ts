import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: vi.fn() }));

import { feeExample, readFeeExample } from "@/lib/fee-example";

describe("feeExample", () => {
  const settings = { fee_part_ai_cents: 25, fee_part_running_cents: 20, zinc_fee_cents: 100, card_fee_bps: 290, card_fee_fixed_cents: 30 };

  it("splits the fee on a gift the way the (i) sheet does, from today's settings", () => {
    // The home page's cost screen: $9.99, no shipping, $0.65 tax.
    expect(feeExample(1064, settings)).toEqual({ totalCents: 213, orderingCents: 100, aiCents: 25, hostingCents: 20, cardCents: 68, cardBps: 290, cardFixedCents: 30 });
  });

  it("follows the settings when they change", () => {
    expect(feeExample(1064, { ...settings, fee_part_ai_cents: 65, fee_part_running_cents: 35 })).toEqual({
      totalCents: 269,
      orderingCents: 100,
      aiCents: 65,
      hostingCents: 35,
      cardCents: 69,
      cardBps: 290,
      cardFixedCents: 30,
    });
  });

  it("a missing, null or empty setting gives no example rather than a guess", () => {
    const missing: Record<string, unknown> = { ...settings };
    delete missing.card_fee_bps;
    expect(feeExample(1064, missing)).toBeNull();
    expect(feeExample(1064, { ...settings, card_fee_bps: null })).toBeNull();
    expect(feeExample(1064, { ...settings, card_fee_bps: "" })).toBeNull();
    expect(feeExample(1064, { ...settings, card_fee_bps: "290" })).not.toBeNull();
  });

  const db = (reply: { data: { key: string; value: unknown }[] | null; error: { message: string } | null }) =>
    ({ schema: () => ({ from: () => ({ select: () => ({ in: async () => reply }) }) }) }) as never;

  it("readFeeExample throws on a failed read or a missing setting, so the caller logs it", async () => {
    await expect(readFeeExample(db({ data: null, error: { message: "down" } }), 1064)).rejects.toThrow(/down/);
    const rows = Object.entries(settings).map(([key, value]) => ({ key, value }));
    await expect(readFeeExample(db({ data: rows.slice(1), error: null }), 1064)).rejects.toThrow(/missing/);
    await expect(readFeeExample(db({ data: rows, error: null }), 1064)).resolves.toMatchObject({ totalCents: 213 });
  });
});
