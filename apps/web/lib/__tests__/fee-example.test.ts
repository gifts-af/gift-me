import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: vi.fn() }));

import { feeExample } from "@/lib/fee-example";

describe("feeExample", () => {
  const settings = { fee_part_ai_cents: 25, fee_part_running_cents: 20, zinc_fee_cents: 100, card_fee_bps: 290, card_fee_fixed_cents: 30 };

  it("splits the fee on a gift the way the (i) sheet does, from today's settings", () => {
    // The home page's cost screen: $9.99, no shipping, $0.65 tax.
    expect(feeExample(1064, settings)).toEqual({ totalCents: 213, orderingCents: 100, aiCents: 25, hostingCents: 20, cardCents: 68 });
  });

  it("follows the settings when they change", () => {
    expect(feeExample(1064, { ...settings, fee_part_ai_cents: 65, fee_part_running_cents: 35 })).toEqual({
      totalCents: 269,
      orderingCents: 100,
      aiCents: 65,
      hostingCents: 35,
      cardCents: 69,
    });
  });

  it("a missing setting gives no example rather than a guess", () => {
    const { card_fee_bps: _, ...missing } = settings;
    expect(feeExample(1064, missing)).toBeNull();
  });
});
