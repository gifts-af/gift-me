import { beforeEach, describe, expect, it, vi } from "vitest";

// fixAddressAction's own checks and what it hands the module; fixHeldAddress itself runs against
// the real database in fix-address-db.test.ts.
const { createClient, fixHeldAddress, buyingWiring, revalidatePath } = vi.hoisted(() => ({
  createClient: vi.fn(),
  fixHeldAddress: vi.fn(),
  buyingWiring: vi.fn(),
  revalidatePath: vi.fn(),
}));
vi.mock("next/cache", () => ({ revalidatePath }));
vi.mock("@/lib/supabase/server", () => ({ createClient }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: vi.fn() }));
vi.mock("@/lib/wiring", () => ({ buyingWiring, lookupWiring: vi.fn(), roundDbDeps: vi.fn() }));
vi.mock("@/modules/concierge", () => ({ fixHeldAddress, MAX_BUDGET_CENTS: 1 }));

import { fixAddressAction } from "../actions";

const ROUND = "00000000-0000-4000-8000-000000000001";
const TYPED = { firstName: "Alex", lastName: "Morgan", line1: "88 Pine Avenue", line2: "Apt 3C", city: "Denver", state: "CO", zip: "80203" };
const form = (o: Record<string, string>) => {
  const f = new FormData();
  for (const [k, v] of Object.entries(o)) f.set(k, v);
  return f;
};
const signedIn = () => createClient.mockResolvedValue({ auth: { getClaims: async () => ({ data: { claims: { sub: "u1" } } }) } });

beforeEach(() => vi.clearAllMocks());

describe("fixAddressAction", () => {
  it("refuses a round id that isn't one before reading the session", async () => {
    expect(await fixAddressAction("not-a-round", form(TYPED))).toEqual({ ok: false, error: "bad_form" });
    expect(createClient).not.toHaveBeenCalled();
    expect(fixHeldAddress).not.toHaveBeenCalled();
  });

  it("needs a session", async () => {
    createClient.mockResolvedValue({ auth: { getClaims: async () => ({ data: null }) } });
    expect(await fixAddressAction(ROUND, form(TYPED))).toEqual({ ok: false, error: "session" });
    expect(fixHeldAddress).not.toHaveBeenCalled();
  });

  it("orders nothing while Zinc isn't wired", async () => {
    signedIn();
    buyingWiring.mockResolvedValue({ purchase: null });
    expect(await fixAddressAction(ROUND, form(TYPED))).toEqual({ ok: false, error: "zinc_off" });
    expect(fixHeldAddress).not.toHaveBeenCalled();
  });

  it("passes the signed-in user and the typed address, and refreshes the gift's page", async () => {
    signedIn();
    const purchase = { db: {} };
    buyingWiring.mockResolvedValue({ purchase });
    fixHeldAddress.mockResolvedValue({ ok: true, status: "placing" });
    expect(await fixAddressAction(ROUND, form(TYPED))).toEqual({ ok: true, status: "placing" });
    expect(fixHeldAddress).toHaveBeenCalledWith({ userId: "u1", roundId: ROUND, address: TYPED }, purchase);
    expect(revalidatePath).toHaveBeenCalledWith(`/rounds/${ROUND}`);
  });
});
