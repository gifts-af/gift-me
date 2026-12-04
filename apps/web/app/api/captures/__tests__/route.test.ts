import { beforeEach, describe, expect, it, vi } from "vitest";

const createStore = vi.fn();
const processCapture = vi.fn();
const { recorder, costRecorder, createAdminClient } = vi.hoisted(() => ({
  recorder: async () => {},
  costRecorder: vi.fn(),
  createAdminClient: vi.fn(),
}));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient }));
vi.mock("@/modules/concierge", async () => {
  const actual = await vi.importActual<typeof import("@/modules/concierge/capture/capture")>(
    "@/modules/concierge/capture/capture",
  );
  return {
    parseCaptureForm: actual.parseCaptureForm,
    saveCapture: actual.saveCapture,
    createSupabaseCaptureStore: (token: string) => createStore(token),
    costRecorder,
    processCapture: (...args: unknown[]) => processCapture(...args),
  };
});

import { OPTIONS, POST } from "../route";

const ID = "abcdefghijklmnop";
const ORIGIN = `chrome-extension://${ID}`;

function form(overrides: Record<string, string | Blob> = {}) {
  const f = new FormData();
  f.set("person_id", "p1");
  f.set("url", "https://shop.test/x");
  f.set("title", "Thing");
  f.set("text", "hello");
  f.set("screenshot", new Blob(["jpg"], { type: "image/jpeg" }), "s.jpg");
  for (const [k, v] of Object.entries(overrides)) f.set(k, v);
  return f;
}

function post(headers: Record<string, string>, body: FormData = form(), query = "") {
  return new Request(`https://app.test/api/captures${query}`, { method: "POST", headers, body });
}

const fakeStore = () => ({
  limits: async () => ({ textMaxChars: 100, screenshotMaxBytes: 1000 }),
  personExists: async () => true,
  insertCapture: async () => ({ id: "c1", userId: "u1" }),
  uploadScreenshot: async () => {},
  setScreenshotPath: async () => {},
  deleteCapture: async () => {},
});

beforeEach(() => {
  vi.stubEnv("NEXT_PUBLIC_EXTENSION_ID", ID);
  createStore.mockReset();
  processCapture.mockReset();
  costRecorder.mockReset().mockReturnValue(recorder);
});

describe("OPTIONS", () => {
  it("answers the extension's preflight", async () => {
    const res = await OPTIONS(
      new Request("https://app.test/api/captures", { method: "OPTIONS", headers: { origin: ORIGIN } }),
    );
    expect(res.status).toBe(204);
    expect(res.headers.get("access-control-allow-origin")).toBe(ORIGIN);
    expect(res.headers.get("access-control-allow-headers")).toContain("authorization");
    expect(res.headers.get("access-control-allow-methods")).toBe("POST, OPTIONS");
    expect(res.headers.get("vary")).toBe("Origin");
  });

  it("gives another origin no Allow-Origin", async () => {
    const res = await OPTIONS(
      new Request("https://app.test/api/captures", { method: "OPTIONS", headers: { origin: "https://evil.test" } }),
    );
    expect(res.headers.get("access-control-allow-origin")).toBeNull();
  });
});

describe("POST", () => {
  it("gives another origin no Allow-Origin", async () => {
    const res = await POST(post({ origin: "https://evil.test" }));
    expect(res.status).toBe(401);
    expect(res.headers.get("access-control-allow-origin")).toBeNull();
  });

  it("401 without a bearer token", async () => {
    const res = await POST(post({ origin: ORIGIN }));
    expect(res.status).toBe(401);
    expect(res.headers.get("access-control-allow-origin")).toBe(ORIGIN);
  });

  it("401 when the store rejects the token", async () => {
    createStore.mockResolvedValue(null);
    const res = await POST(post({ origin: ORIGIN, authorization: "Bearer bad" }));
    expect(res.status).toBe(401);
    expect(createStore).toHaveBeenCalledWith("bad");
  });

  it("400 for a bad form", async () => {
    createStore.mockResolvedValue(fakeStore());
    const res = await POST(post({ origin: ORIGIN, authorization: "Bearer t" }, form({ person_id: "" })));
    expect(res.status).toBe(400);
    expect(res.headers.get("access-control-allow-origin")).toBe(ORIGIN);
  });

  it("201 with the id and what was learned on success", async () => {
    const store = fakeStore();
    createStore.mockResolvedValue(store);
    const extraction = { status: "extracted", facts: [{ id: "f1", category: "wants", value: "a vise" }] };
    processCapture.mockResolvedValue(extraction);
    const res = await POST(post({ origin: ORIGIN, authorization: "Bearer t" }));
    expect(res.status).toBe(201);
    expect(await res.json()).toEqual({ id: "c1", extraction });
    expect(processCapture).toHaveBeenCalledWith(store, expect.any(Function), recorder, "c1");
    // Costs are written with the service role, never the user's own token.
    expect(costRecorder).toHaveBeenCalledWith(createAdminClient);
    expect(res.headers.get("access-control-allow-origin")).toBe(ORIGIN);
  });

  // The store extension before ALL-205 refuses a whole read that has a category it doesn't know.
  describe("Life facts (ALL-205 AC-4)", () => {
    const read = {
      status: "extracted",
      facts: [
        { id: "f1", category: "life", value: "spouse, 3 kids, yellow Lab" },
        { id: "f2", category: "interest", value: "beach days" },
      ],
    };

    it("are left out for an extension that doesn't say it skips unknown categories", async () => {
      createStore.mockResolvedValue(fakeStore());
      processCapture.mockResolvedValue(read);
      const res = await POST(post({ origin: ORIGIN, authorization: "Bearer t" }));
      expect((await res.json()).extraction.facts).toEqual([{ id: "f2", category: "interest", value: "beach days" }]);
    });

    it("are sent to one that asks with ?facts=2", async () => {
      createStore.mockResolvedValue(fakeStore());
      processCapture.mockResolvedValue(read);
      const res = await POST(post({ origin: ORIGIN, authorization: "Bearer t" }, form(), "?facts=2"));
      expect((await res.json()).extraction).toEqual(read);
    });
  });

  it("still 201, with extraction failed, when reading the capture throws", async () => {
    createStore.mockResolvedValue(fakeStore());
    processCapture.mockRejectedValue(new Error("page said: Dad's surprise party"));
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    const res = await POST(post({ origin: ORIGIN, authorization: "Bearer t" }));
    expect(res.status).toBe(201);
    expect(await res.json()).toEqual({ id: "c1", extraction: { status: "failed", facts: [] } });
    // E6: one event with ids and the error type, never the error's text.
    expect(error).not.toHaveBeenCalled();
    expect(JSON.parse(log.mock.calls[0][0] as string)).toMatchObject({ event: "capture.extract_error", capture_id: "c1", error: "Error" });
    expect(log.mock.calls[0][0]).not.toContain("surprise");
    log.mockRestore();
    error.mockRestore();
  });

  it("500 when the extension id is not configured", async () => {
    vi.stubEnv("NEXT_PUBLIC_EXTENSION_ID", "");
    const spy = vi.spyOn(console, "log").mockImplementation(() => {});
    const res = await POST(post({ origin: ORIGIN, authorization: "Bearer t" }));
    expect(res.status).toBe(500);
    expect(spy).toHaveBeenCalledWith(expect.stringContaining("extension.origin_unset"));
  });
});
