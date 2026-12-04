import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { MockInstance } from "vitest";
import type { CandidateFact, ExtractInput } from "@/lib/ai/extract";
import { CaptureNotFound, factKey, processCapture, selectFacts } from "../capture/extract";
import type { StoredCapture } from "../capture/store";
import type { Cost } from "../costs/record";
import { FakeCaptureStore } from "./fake-capture-store";

const fact = (category: CandidateFact["category"], value: string, confidence = 0.9): CandidateFact => ({
  category,
  value,
  confidence,
});

describe("factKey", () => {
  it("ignores case and spacing", () => {
    expect(factKey("owns", "  Owala   Water bottle ")).toBe(factKey("owns", "owala water bottle"));
  });

  it("keeps categories apart", () => {
    expect(factKey("owns", "vise")).not.toBe(factKey("wants", "vise"));
  });
});

describe("selectFacts", () => {
  it("drops facts under the confidence cut and keeps those at or above it", () => {
    const { keep } = selectFacts([fact("wants", "a", 0.4), fact("wants", "b", 0.8), fact("wants", "c", 0.6)], new Set(), 60);
    expect(keep.map((f) => f.value)).toEqual(["b", "c"]);
  });

  it("drops sensitive facts and counts them", () => {
    const { keep, blocked } = selectFacts([fact("constraint", "takes blood pressure meds"), fact("wants", "vise")], new Set(), 60);
    expect(keep.map((f) => f.value)).toEqual(["vise"]);
    expect(blocked).toBe(1);
  });

  it("drops facts the person already has, including removed ones", () => {
    const { keep } = selectFacts([fact("owns", "Owala bottle")], new Set([factKey("owns", "owala bottle")]), 60);
    expect(keep).toEqual([]);
  });

  it("keeps one of two identical facts in the same output", () => {
    const { keep } = selectFacts([fact("owns", "Kettle"), fact("owns", "kettle")], new Set(), 60);
    expect(keep).toHaveLength(1);
  });

  // T42, T110: the prompt says never to record an @handle; this catches a slip.
  it("drops a fact that holds an @handle, counted as blocked", () => {
    const { keep, blocked } = selectFacts([fact("life", "spouse (@marco_r)"), fact("life", "a yellow Lab"), fact("interest", "email me at a@b")], new Set(), 60);
    expect(keep.map((f) => f.value)).toEqual(["a yellow Lab", "email me at a@b"]);
    expect(blocked).toBe(1);
  });
});

describe("processCapture", () => {
  let store: FakeCaptureStore;
  let log: MockInstance<typeof console.log>;
  let calls: ExtractInput[];
  let timeouts: number[];
  let reply: () => Promise<CandidateFact[]>;
  const extract = async (input: ExtractInput, options: { timeoutMs: number }) => {
    calls.push(input);
    timeouts.push(options.timeoutMs);
    return { facts: await reply(), costCents };
  };
  let costCents: number | null;
  let costs: Cost[];
  const recordCost = async (cost: Cost) => {
    costs.push(cost);
  };

  function capture(over: Partial<StoredCapture> = {}): StoredCapture {
    const c: StoredCapture = {
      id: "cap-1",
      personId: "p1",
      status: "pending",
      relationship: "father",
      url: "https://www.instagram.com/p/x",
      title: "Instagram",
      text: "My vise gave out",
      note: null,
      screenshotPath: "user-1/cap-1.jpg",
      screenshotType: "image/jpeg",
      ...over,
    };
    store.captures.set(c.id, c);
    return c;
  }

  beforeEach(() => {
    store = new FakeCaptureStore();
    store.screenshots.set("user-1/cap-1.jpg", new Uint8Array([1, 2, 3]));
    calls = [];
    timeouts = [];
    costCents = 0.1966;
    costs = [];
    reply = async () => [fact("wants", "a new rotary vise"), fact("owns", "old vise", 0.3)];
    log = vi.spyOn(console, "log").mockImplementation(() => {});
  });

  afterEach(() => {
    log.mockRestore();
  });

  it("saves the kept facts and marks the capture extracted", async () => {
    capture();
    const result = await processCapture(store, extract, recordCost, "cap-1");
    expect(result.status).toBe("extracted");
    expect(result.facts.map((f) => f.value)).toEqual(["a new rotary vise"]);
    expect(store.facts).toHaveLength(1);
    expect(store.captures.get("cap-1")!.status).toBe("extracted");
  });

  it("sends the relationship and screenshot, not a name", async () => {
    capture();
    await processCapture(store, extract, recordCost, "cap-1");
    expect(calls[0].relationship).toBe("father");
    expect(calls[0].screenshot).toEqual({ bytes: new Uint8Array([1, 2, 3]), type: "image/jpeg" });
    expect(Object.keys(calls[0])).not.toContain("name");
  });

  it("tells the model what's already recorded about this person, removed facts included", async () => {
    capture();
    store.facts.push(
      { id: "f1", personId: "p1", captureId: "old", category: "owns", value: "UCF pocket t-shirt (dark gray)", active: true },
      { id: "f2", personId: "p1", captureId: "old", category: "interest", value: "golf", active: false },
      { id: "f3", personId: "p2", captureId: "other", category: "interest", value: "knitting", active: true },
    );
    await processCapture(store, extract, recordCost, "cap-1");
    expect(calls[0].known).toEqual(["Already has: UCF pocket t-shirt (dark gray)", "Into: golf"]);
  });

  it("strips contact details from the known facts sent to the model, not from the saved ones (ALL-134)", async () => {
    capture();
    store.facts.push({ id: "f1", personId: "p1", captureId: "old", category: "interest", value: "letters, write to 12 Elm St", active: true });
    reply = async () => [fact("interest", "letters, write to 12 Elm St")];
    const result = await processCapture(store, extract, recordCost, "cap-1");
    expect(calls[0].known).toEqual(["Into: letters, write to [contact removed]"]);
    // The duplicate check still uses the real value, so the same fact isn't saved twice.
    expect(result.facts).toEqual([]);
    expect(store.facts[0].value).toBe("letters, write to 12 Elm St");
  });

  it("strips contact details from the buyer's note, but not from page text, title or URL (T42, ALL-134)", async () => {
    capture({ note: "for his workshop at 12 Elm St, call 555-123-4567", text: "Visit us at 12 Elm St", title: "Shop, 555-123-4567" });
    await processCapture(store, extract, recordCost, "cap-1");
    expect(calls[0].note).toBe("for his workshop at [contact removed], call [contact removed]");
    expect(calls[0].text).toBe("Visit us at 12 Elm St");
    expect(calls[0].title).toBe("Shop, 555-123-4567");
    expect(calls[0].url).toBe("https://www.instagram.com/p/x");
  });

  it("strips contact details from an emailed note's text and title, which have no URL (ALL-134)", async () => {
    capture({ url: "", title: "Re: 555-123-4567", text: "write to 12 elm st", note: null });
    await processCapture(store, extract, recordCost, "cap-1");
    expect(calls[0].text).toBe("write to [contact removed]");
    expect(calls[0].title).toBe("Re: [contact removed]");
  });

  it("tells the model nothing is recorded for a new person", async () => {
    capture();
    await processCapture(store, extract, recordCost, "cap-1");
    expect(calls[0].known).toEqual([]);
  });

  it("doesn't mark a capture failed when an overlapping read already succeeded", async () => {
    capture();
    reply = async () => {
      // Another read (Try again, or Read it now) finished first.
      store.captures.get("cap-1")!.status = "extracted";
      throw new Error("timed out");
    };
    const result = await processCapture(store, extract, recordCost, "cap-1");
    expect(result.status).toBe("failed");
    expect(store.captures.get("cap-1")!.status).toBe("extracted");
  });

  it("gives the model the timeout from settings", async () => {
    capture();
    store.extraction.timeoutMs = 1234;
    await processCapture(store, extract, recordCost, "cap-1");
    expect(timeouts).toEqual([1234]);
  });

  it("marks a page with nothing confident as extracted with no facts", async () => {
    capture();
    reply = async () => [];
    const result = await processCapture(store, extract, recordCost, "cap-1");
    expect(result).toEqual({ status: "extracted", facts: [] });
  });

  it("marks failed and saves nothing when the model call throws", async () => {
    capture();
    reply = async () => {
      throw new Error("gateway down");
    };
    const result = await processCapture(store, extract, recordCost, "cap-1");
    expect(result).toEqual({ status: "failed", facts: [] });
    expect(store.facts).toEqual([]);
    expect(store.captures.get("cap-1")!.status).toBe("failed");
  });

  it("without paid features, leaves the capture saved and makes no AI call (ALL-94)", async () => {
    capture();
    store.paidFeatures = false;
    const result = await processCapture(store, extract, recordCost, "cap-1");
    expect(result).toEqual({ status: "pending", facts: [] });
    expect(calls).toHaveLength(0);
    expect(store.downloads).toHaveLength(0);
    expect(store.captures.get("cap-1")!.status).toBe("pending");
    const events = log.mock.calls.map(([line]) => JSON.parse(line as string));
    expect(events).toContainEqual(expect.objectContaining({ event: "capture.read_needs_paid_features", capture_id: "cap-1", user_id: "user-1" }));
  });

  it.each([
    ["user_limit", "user", undefined],
    ["total_limit", "total", true],
  ] as const)(
    "AC-25: past the day's reads (%s), keeps the capture saved and unread, with no AI call; alerts only for the total",
    async (answer, limit, alert) => {
      capture();
      store.readAnswer = answer;
      const result = await processCapture(store, extract, recordCost, "cap-1");
      expect(result).toEqual({ status: "pending", facts: [], reason: "read_limit" });
      expect(calls).toHaveLength(0);
      expect(store.downloads).toHaveLength(0);
      expect(costs).toEqual([]);
      expect(store.captures.get("cap-1")!.status).toBe("pending");
      const events = log.mock.calls.map(([line]) => JSON.parse(line as string));
      const event = events.find((e) => e.event === "capture.read_limit");
      expect(event).toMatchObject({ capture_id: "cap-1", person_id: "p1", user_id: "user-1", limit });
      expect(event.alert).toBe(alert);
    },
  );

  it("AC-25: an account the database says isn't paid takes no read and calls no AI", async () => {
    capture();
    store.readAnswer = "not_paid";
    expect(await processCapture(store, extract, recordCost, "cap-1")).toEqual({ status: "pending", facts: [] });
    expect(calls).toHaveLength(0);
    expect(store.captures.get("cap-1")!.status).toBe("pending");
  });

  it("AC-25: each read takes one place for the day; an already-read capture takes none", async () => {
    capture();
    await processCapture(store, extract, recordCost, "cap-1");
    expect(store.readsTaken).toBe(1);
    await processCapture(store, extract, recordCost, "cap-1");
    expect(store.readsTaken).toBe(1);
  });

  it("AC-25: takes no place while reading is off or without paid features", async () => {
    capture();
    store.extraction.enabled = false;
    await processCapture(store, extract, recordCost, "cap-1");
    store.extraction.enabled = true;
    store.paidFeatures = false;
    await processCapture(store, extract, recordCost, "cap-1");
    expect(store.readsTaken).toBe(0);
  });

  it("makes no AI call when the paid-features check itself fails (ALL-94)", async () => {
    capture();
    store.failPaidCheck = true;
    await expect(processCapture(store, extract, recordCost, "cap-1")).rejects.toThrow("check failed");
    expect(calls).toHaveLength(0);
    expect(store.captures.get("cap-1")!.status).toBe("pending");
  });

  it("leaves the capture pending and skips the model when extraction is off", async () => {
    capture();
    store.extraction.enabled = false;
    const result = await processCapture(store, extract, recordCost, "cap-1");
    expect(result).toEqual({ status: "pending", facts: [] });
    expect(calls).toEqual([]);
  });

  it("reads a failed capture again", async () => {
    capture({ status: "failed" });
    const result = await processCapture(store, extract, recordCost, "cap-1");
    expect(result.status).toBe("extracted");
    expect(calls).toHaveLength(1);
  });

  it("returns an extracted capture's facts without reading it again", async () => {
    capture();
    await processCapture(store, extract, recordCost, "cap-1");
    const again = await processCapture(store, extract, recordCost, "cap-1");
    expect(calls).toHaveLength(1);
    expect(again.facts.map((f) => f.value)).toEqual(["a new rotary vise"]);
    expect(store.facts).toHaveLength(1);
  });

  it("sends image/png for a PNG capture", async () => {
    capture({ screenshotPath: "user-1/cap-1.png", screenshotType: "image/png" });
    store.screenshots.set("user-1/cap-1.png", new Uint8Array([4, 5]));
    await processCapture(store, extract, recordCost, "cap-1");
    expect(calls[0].screenshot).toEqual({ bytes: new Uint8Array([4, 5]), type: "image/png" });
  });

  it("works with text only when there's no screenshot", async () => {
    capture({ screenshotPath: null });
    await processCapture(store, extract, recordCost, "cap-1");
    expect(store.downloads).toEqual([]);
    expect(calls[0].screenshot).toBeNull();
  });

  it("throws CaptureNotFound for an unknown or someone else's capture", async () => {
    await expect(processCapture(store, extract, recordCost, "nope")).rejects.toBeInstanceOf(CaptureNotFound);
  });

  it("logs one event with ids and counts only", async () => {
    capture({ text: "secret page text" });
    reply = async () => [fact("wants", "a new rotary vise"), fact("constraint", "on chemo")];
    await processCapture(store, extract, recordCost, "cap-1");
    const lines = log.mock.calls.map((c) => JSON.parse(String(c[0])));
    const event = lines.find((l) => l.event === "capture.extracted");
    expect(event).toMatchObject({ capture_id: "cap-1", person_id: "p1", facts: 1, blocked: 1 });
    expect(typeof event.ms).toBe("number");
    expect(JSON.stringify(lines)).not.toMatch(/rotary|chemo|secret|Instagram/);
  });

  it("logs a failure event without the error's text", async () => {
    capture();
    reply = async () => {
      throw new Error("gateway said: My vise gave out");
    };
    await processCapture(store, extract, recordCost, "cap-1");
    const lines = log.mock.calls.map((c) => JSON.parse(String(c[0])));
    expect(lines.find((l) => l.event === "capture.extract_failed")).toMatchObject({ capture_id: "cap-1", person_id: "p1" });
    expect(JSON.stringify(lines)).not.toMatch(/vise/);
  });

  describe("what a read cost (ALL-144 AC-3, AC-4)", () => {
    const refusal = () => Object.assign(new Error("refused"), { statusCode: 402 });
    const reported = { userId: "user-1", kind: "ai_capture", cents: 0.1966, estimated: false };
    const estimate = { userId: "user-1", kind: "ai_capture", cents: 2, estimated: true };

    it("is recorded once, as the Gateway reported it", async () => {
      capture();
      await processCapture(store, extract, recordCost, "cap-1");
      expect(costs).toEqual([reported]);
    });

    it("keeps a reported cost of zero", async () => {
      capture();
      costCents = 0;
      await processCapture(store, extract, recordCost, "cap-1");
      expect(costs).toEqual([{ ...reported, cents: 0 }]);
    });

    it("is the setting's estimate when the Gateway didn't say", async () => {
      capture();
      costCents = null;
      store.extraction.readEstimateCents = 7;
      await processCapture(store, extract, recordCost, "cap-1");
      expect(costs).toEqual([{ ...estimate, cents: 7 }]);
    });

    it("is the estimate when the call failed and may have been charged", async () => {
      capture();
      reply = async () => {
        throw new Error("timed out");
      };
      expect((await processCapture(store, extract, recordCost, "cap-1")).status).toBe("failed");
      expect(costs).toEqual([estimate]);
    });

    it("isn't recorded when the call was refused, and the capture still fails", async () => {
      capture();
      reply = async () => {
        throw refusal();
      };
      expect(await processCapture(store, extract, recordCost, "cap-1")).toEqual({ status: "failed", facts: [] });
      expect(store.captures.get("cap-1")!.status).toBe("failed");
      expect(costs).toEqual([]);
    });

    it("isn't recorded when something failed before the call", async () => {
      capture({ screenshotPath: "user-1/missing.jpg" });
      expect((await processCapture(store, extract, recordCost, "cap-1")).status).toBe("failed");
      expect(calls).toEqual([]);
      expect(costs).toEqual([]);
    });

    it("isn't recorded for a capture that isn't read", async () => {
      capture({ status: "extracted" });
      await processCapture(store, extract, recordCost, "cap-1");
      capture();
      store.extraction.enabled = false;
      await processCapture(store, extract, recordCost, "cap-1");
      store.extraction.enabled = true;
      store.paidFeatures = false;
      await processCapture(store, extract, recordCost, "cap-1");
      expect(costs).toEqual([]);
    });

    it("is recorded once, as reported, when saving the facts fails", async () => {
      capture();
      store.failInsertFacts = true;
      expect((await processCapture(store, extract, recordCost, "cap-1")).status).toBe("failed");
      expect(costs).toEqual([reported]);
    });

    it.each([
      ["rejects", async () => Promise.reject(new Error("down"))],
      [
        "throws",
        () => {
          throw new Error("down");
        },
      ],
    ] as [string, () => Promise<void>][])("doesn't change the result or what's saved when the recorder %s", async (_label, broken) => {
      capture();
      const result = await processCapture(store, extract, broken, "cap-1");
      expect(result).toEqual({ status: "extracted", facts: [expect.objectContaining({ value: "a new rotary vise" })] });
      expect(store.facts).toHaveLength(1);
      expect(store.captures.get("cap-1")!.status).toBe("extracted");
    });

    it("doesn't hold up saving the facts, and is finished before the read returns", async () => {
      capture();
      let statusWhenRecorded: string | undefined;
      const slow = async () => {
        await new Promise((resolve) => setTimeout(resolve, 20));
        statusWhenRecorded = store.captures.get("cap-1")!.status;
      };
      await processCapture(store, extract, slow, "cap-1");
      expect(statusWhenRecorded).toBe("extracted");
    });

    it("is still recorded when marking the capture failed throws", async () => {
      capture();
      reply = async () => {
        throw new Error("timed out");
      };
      store.setCaptureStatus = async () => {
        throw new Error("db down");
      };
      await expect(processCapture(store, extract, recordCost, "cap-1")).rejects.toThrow("db down");
      expect(costs).toEqual([estimate]);
    });
  });
});
