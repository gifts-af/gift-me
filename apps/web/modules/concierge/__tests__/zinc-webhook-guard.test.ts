// The webhook route's check before it trusts a body (ALL-32): the size cap.
import { describe, expect, it } from "vitest";
import { readCappedBody } from "../zinc/guard";

const req = (body: string, headers: Record<string, string> = {}) =>
  new Request("https://x.test/api/zinc/webhook/app", { method: "POST", body, headers });

describe("readCappedBody", () => {
  it("413 when content-length is over the cap", async () => {
    expect(await readCappedBody(req("x", { "content-length": "101" }), async () => 100)).toEqual({ ok: false, status: 413 });
  });

  it("413 when there is no content-length and the stream goes over the cap", async () => {
    const stream = new ReadableStream({
      start(c) {
        c.enqueue(new TextEncoder().encode("a".repeat(60)));
        c.enqueue(new TextEncoder().encode("a".repeat(60)));
        c.close();
      },
    });
    const r = new Request("https://x.test/w", { method: "POST", body: stream, duplex: "half" } as RequestInit);
    expect(r.headers.get("content-length")).toBeNull();
    expect(await readCappedBody(r, async () => 100)).toEqual({ ok: false, status: 413 });
  });

  it("returns the body when within the cap", async () => {
    expect(await readCappedBody(req('{"a":1}'), async () => 100)).toEqual({ ok: true, body: '{"a":1}' });
  });
});
