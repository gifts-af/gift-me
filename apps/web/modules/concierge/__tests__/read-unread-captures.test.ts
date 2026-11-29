// What Read them now (readUnreadCaptures) says, with the capture list and processCapture faked:
// the reads themselves are covered by capture-extract.test.ts, the cap by open_concierge_guards.
import { beforeEach, describe, expect, it, vi } from "vitest";

const { processCapture, list } = vi.hoisted(() => ({ processCapture: vi.fn(), list: vi.fn() }));
vi.mock("server-only", () => ({}));
vi.mock("../capture/extract", () => ({ processCapture }));
vi.mock("../capture/supabase-store", () => ({ createCookieCaptureStore: async () => ({ userId: "u1" }) }));
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    schema: () => ({ from: () => ({ select: () => ({ eq: () => ({ in: () => ({ order: list }) }) }) }) }),
  }),
}));

const { readUnreadCaptures, READ_LIMIT_MESSAGE } = await import("../capture/facts");
const extract = vi.fn();
const recordCost = vi.fn();

beforeEach(() => {
  processCapture.mockReset();
  list.mockResolvedValue({ data: [{ id: "c1" }, { id: "c2" }, { id: "c3" }], error: null });
});

describe("readUnreadCaptures", () => {
  it("reads every unread capture", async () => {
    processCapture.mockResolvedValue({ status: "extracted", facts: [] });
    expect(await readUnreadCaptures(extract, recordCost, "p1")).toEqual({ ok: true });
    expect(processCapture).toHaveBeenCalledTimes(3);
  });

  it("AC-25: at the day's read limit, stops and says to try tomorrow", async () => {
    processCapture
      .mockResolvedValueOnce({ status: "extracted", facts: [] })
      .mockResolvedValueOnce({ status: "pending", facts: [], reason: "read_limit" });
    expect(await readUnreadCaptures(extract, recordCost, "p1")).toEqual({ ok: false, error: READ_LIMIT_MESSAGE });
    expect(READ_LIMIT_MESSAGE).toBe("You've read today's captures. Try again tomorrow.");
    expect(processCapture).toHaveBeenCalledTimes(2);
  });

  it("a failed read still asks to try again", async () => {
    processCapture.mockResolvedValue({ status: "failed", facts: [] });
    expect(await readUnreadCaptures(extract, recordCost, "p1")).toEqual({ ok: false, error: "Couldn't read them. Try again." });
  });
});
