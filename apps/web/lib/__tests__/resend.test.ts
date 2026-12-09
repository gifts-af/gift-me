import { describe, expect, it } from "vitest";
import { sendEmail } from "../resend";

const email = { to: "a@b.test", subject: "Hi", text: "x" };

function fakeFetch(respond: () => Promise<Response>) {
  const calls: RequestInit[] = [];
  const fetch = (async (_url: string, init: RequestInit) => {
    calls.push(init);
    return respond();
  }) as unknown as typeof globalThis.fetch;
  return { fetch, calls };
}

const ok = () => Promise.resolve(new Response(JSON.stringify({ id: "re_1" }), { status: 200 }));

describe("sendEmail", () => {
  it("sends Idempotency-Key when given, and no such header otherwise", async () => {
    const f = fakeFetch(ok);
    await sendEmail({ ...email, idempotencyKey: "batch-1" }, { apiKey: "k", fetch: f.fetch });
    await sendEmail(email, { apiKey: "k", fetch: f.fetch });
    expect((f.calls[0].headers as Record<string, string>)["Idempotency-Key"]).toBe("batch-1");
    expect(Object.keys(f.calls[1].headers as Record<string, string>)).not.toContain("Idempotency-Key");
  });

  it("a thrown fetch is a failure that may have been sent", async () => {
    const f = fakeFetch(() => Promise.reject(new Error("socket hang up")));
    expect(await sendEmail(email, { apiKey: "k", fetch: f.fetch })).toEqual({ ok: false, error: "socket hang up", maybeSent: true });
  });

  it("a 500 is a plain refusal without a key", async () => {
    const f = fakeFetch(() => Promise.resolve(new Response("", { status: 500 })));
    expect(await sendEmail(email, { apiKey: "k", fetch: f.fetch })).toEqual({ ok: false, error: "Resend responded 500" });
  });

  it.each([500, 502, 504, 409])("with a key, a %i may have been sent", async (status) => {
    const f = fakeFetch(() => Promise.resolve(new Response("", { status })));
    expect(await sendEmail({ ...email, idempotencyKey: "b" }, { apiKey: "k", fetch: f.fetch })).toEqual({
      ok: false,
      error: `Resend responded ${status}`,
      maybeSent: true,
    });
  });

  it.each([422, 429])("with a key, a %i is still a refusal", async (status) => {
    const f = fakeFetch(() => Promise.resolve(new Response("", { status })));
    expect(await sendEmail({ ...email, idempotencyKey: "b" }, { apiKey: "k", fetch: f.fetch })).toEqual({ ok: false, error: `Resend responded ${status}` });
  });
});
