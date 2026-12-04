// The photo repair's real wiring records its Zinc lookups as lookup_photo_repair with no user,
// and records nothing when the repair ceiling refuses. Zinc, the settings and the repair loop
// are faked; the recorder's write itself is tested on the real database in cost-record-db.test.ts.
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@gifts-af/core";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Cost } from "@/modules/concierge";

const recorded: Cost[] = [];
vi.mock("@/modules/concierge", () => ({
  costRecorder: () => async (cost: Cost) => void recorded.push(cost),
  amazonPasteDetails: async (_http: unknown, _key: string, asin: string, takeQuota: () => Promise<boolean>) =>
    (await takeQuota())
      ? { kind: "found", product: { productId: asin, name: "Headband", priceCents: 1195, imageUrl: null } }
      : { kind: "over_limit" },
}));
vi.mock("@/lib/app-settings", () => ({
  appSettingInt: async (key: string) => ({ amazon_paste_lookup_enabled: 1, amazon_paste_lookup_timeout_ms: 5000, zinc_lookup_cents: 1 })[key] ?? 1,
}));
vi.mock("@/lib/log", async (real) => ({ ...(await real<object>()), logEvent: () => {} }));
// The repair loop is tested in photo-repair-db.test.ts; here it only asks for one Amazon lookup.
vi.mock("../photo-repair", () => ({
  repairMissingPhotos: async (_read: unknown, deps: { lookUpAmazon: (asin: string, ownerId: string) => Promise<unknown> }) => {
    await deps.lookUpAmazon("B0G5Z36T3N", "22222222-2222-4222-8222-222222222222");
    return { repaired: 0, failed: 0 };
  },
}));

const { runPhotoRepair } = await import("../photo-repair-wiring");

const admin = (granted: boolean) =>
  ({ schema: () => ({ rpc: async () => ({ data: granted, error: null }) }) }) as unknown as SupabaseClient<Database>;

describe("runPhotoRepair records what its lookups cost", () => {
  beforeEach(() => void recorded.splice(0));

  it("AC-2: one lookup_photo_repair cost at zinc_lookup_cents, estimated, with no user", async () => {
    await runPhotoRepair(admin(true), { base: "https://zinc.test", key: "zn_test" });
    expect(recorded).toEqual([{ userId: null, kind: "lookup_photo_repair", cents: 1, estimated: true }]);
  });

  it("AC-3: nothing when the day's repair ceiling refuses the lookup", async () => {
    await runPhotoRepair(admin(false), { base: "https://zinc.test", key: "zn_test" });
    expect(recorded).toEqual([]);
  });
});
