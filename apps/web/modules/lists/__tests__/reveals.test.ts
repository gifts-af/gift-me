import { beforeEach, describe, expect, it, vi } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@gifts-af/core";
import { hawaiiDay, runReveals } from "../lib/reveals";

const logEvent = vi.hoisted(() => vi.fn());
vi.mock("@/lib/log", () => ({ logEvent, errorFields: () => ({}) }));

beforeEach(() => logEvent.mockReset());

const ALL = {
  list_reveal_enabled: 1, list_reveal_email_enabled: 1, list_reveal_delay_days: 7, list_reveal_join_days: 60,
  list_reveal_catch_up_days: 14, list_reveal_batch_max: 500, list_reveal_since: "2026-12-01",
};

function fakeDb(settings: Record<string, unknown>) {
  const listsFrom = vi.fn();
  const db = {
    schema: (name: string) =>
      name === "concierge"
        ? { from: () => ({ select: () => ({ in: async () => ({ data: Object.entries(settings).map(([key, value]) => ({ key, value })), error: null }) }) }) }
        : { from: listsFrom },
  } as unknown as SupabaseClient<Database>;
  return { db, listsFrom };
}
const deps = { now: new Date("2027-01-01T15:00:00Z"), send: vi.fn(), siteUrl: "https://giftsaf.test" };

describe("runReveals", () => {
  it("skips the day when a setting is missing, and logs it", async () => {
    const missing: Record<string, unknown> = { ...ALL };
    delete missing.list_reveal_since;
    const f = fakeDb(missing);
    expect(await runReveals(f.db, deps)).toEqual({ lists: 0, reveals: 0, gifts: 0, emails: 0 });
    expect(f.listsFrom).not.toHaveBeenCalled();
    expect(logEvent).toHaveBeenCalledWith("list.reveals_skipped", { status: "settings" });
  });

  it("AC-17: does nothing while switched off", async () => {
    const f = fakeDb({ ...ALL, list_reveal_enabled: 0 });
    expect(await runReveals(f.db, deps)).toEqual({ lists: 0, reveals: 0, gifts: 0, emails: 0 });
    expect(f.listsFrom).not.toHaveBeenCalled();
  });
});

describe("hawaiiDay", () => {
  it("turns the day over in Hawaii", () => {
    expect(hawaiiDay(new Date("2026-12-26T09:59:00Z"))).toBe("2026-12-25");
    expect(hawaiiDay(new Date("2026-12-26T10:00:00Z"))).toBe("2026-12-26");
  });
});
