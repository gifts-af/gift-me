import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: vi.fn() }));

import { readConciergeOpen } from "../concierge-open";

const db = (reply: { data: { value: unknown } | null; error: { message: string } | null }) =>
  ({ schema: () => ({ from: () => ({ select: () => ({ eq: () => ({ maybeSingle: async () => reply }) }) }) }) }) as never;

describe("readConciergeOpen", () => {
  it.each([
    [1, true],
    ["1", true],
    [0, false],
    ["0", false],
  ])("reads %j as %s", async (value, open) => {
    expect(await readConciergeOpen(db({ data: { value }, error: null }))).toBe(open);
  });

  it("throws on a missing row or an error, so nothing caches a blip as closed", async () => {
    await expect(readConciergeOpen(db({ data: null, error: null }))).rejects.toThrow("missing");
    await expect(readConciergeOpen(db({ data: null, error: { message: "down" } }))).rejects.toThrow("down");
  });
});
