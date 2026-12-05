import { createHmac } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import { clearWebhook, getWallet, mintSandboxKey, pollDevice, setWebhook, startDevice } from "../zinc/account";
import { ZincError, type ZincHttp } from "../zinc/client";
import { createOrder, findOrderByReference } from "../zinc/orders";
import { placeWithRetry } from "../zinc/retry";
import { parseEvent, verifySignature } from "../zinc/signature";
import type { ZincOrderInput } from "../zinc/types";

const KEY = "zn_test_SECRETKEY123";
type Reply = { status: number; body?: unknown; raw?: string } | Error;
type Call = { method: string; url: string; auth: string | null; body: unknown };

function fake(replies: Reply[], timeoutMs = 1000) {
  const calls: Call[] = [];
  const queue = [...replies];
  const f = (async (url: string, init: RequestInit) => {
    const headers = new Headers(init.headers);
    calls.push({
      method: init.method ?? "GET",
      url,
      auth: headers.get("authorization"),
      body: init.body ? JSON.parse(String(init.body)) : undefined,
    });
    const r = queue.shift();
    if (!r) throw new Error("no reply queued");
    if (r instanceof Error) throw r;
    const text = r.raw ?? (r.body === undefined ? "" : JSON.stringify(r.body));
    return new Response(r.status === 204 ? null : text, { status: r.status });
  }) as unknown as typeof fetch;
  const h: ZincHttp = { base: "https://zinc.test", timeoutMs, fetch: f };
  return { h, calls };
}

const order: ZincOrderInput = {
  reference: "order-1",
  idempotencyKey: "idem-1",
  productUrl: "https://shop.test/p/1",
  maxPriceCents: 5000,
  shipTo: { firstName: "A", lastName: "B", line1: "1 Main", line2: null, city: "Town", state: "CA", postalCode: "94043", country: "US" },
  phone: "6505550100",
  giftMessage: "Happy birthday",
  payment: null,
};
const created = { status: 201, body: { id: "zo_1" } };
const nestedErr = (status: number, code: string, details?: unknown) => ({ status, body: { error: { code, message: "m", details } } });

describe("account", () => {
  it("maps the device code reply", async () => {
    const { h, calls } = fake([
      { status: 200, body: { device_code: "dc", user_code: "ABCD", verification_uri: "https://app.zinc.com/activate", verification_uri_complete: "https://app.zinc.com/activate?c=ABCD", expires_in: 600, interval: 5 } },
    ]);
    const now = new Date("2026-11-06T00:00:00Z");
    const r = await startDevice(h, "Gifts AF", now);
    expect(r).toEqual({ deviceCode: "dc", userCode: "ABCD", verificationUrl: "https://app.zinc.com/activate?c=ABCD", expiresAt: new Date("2026-11-06T00:10:00Z"), intervalSec: 5 });
    expect(calls[0]).toMatchObject({ method: "POST", url: "https://zinc.test/device/code", auth: null });
  });

  it("maps poll replies", async () => {
    const { h } = fake([
      nestedErr(400, "authorization_pending"),
      nestedErr(400, "slow_down"),
      { status: 200, body: { key: KEY } },
      nestedErr(400, "access_denied"),
      nestedErr(400, "expired_token"),
    ]);
    expect(await pollDevice(h, "dc")).toEqual({ status: "pending" });
    expect(await pollDevice(h, "dc")).toEqual({ status: "slow_down" });
    expect(await pollDevice(h, "dc")).toEqual({ status: "approved", apiKey: KEY });
    expect(await pollDevice(h, "dc")).toEqual({ status: "denied" });
    expect(await pollDevice(h, "dc")).toEqual({ status: "expired" });
  });

  it("maps a 429 on the token poll to slow_down", async () => {
    const { h } = fake([nestedErr(429, "rate_limit_exceeded")]);
    expect(await pollDevice(h, "dc")).toEqual({ status: "slow_down" });
  });

  it("mints a sandbox key with no auth", async () => {
    const { h, calls } = fake([{ status: 201, body: { api_key: KEY, claim_url: "x" } }]);
    expect(await mintSandboxKey(h)).toEqual({ apiKey: KEY });
    expect(calls[0].auth).toBeNull();
  });

  it("reads the wallet; auto top-up is unknown", async () => {
    const { h, calls } = fake([{ status: 200, body: { balance: 900, spendable_balance: 800, order_fee_cents: 100 } }]);
    expect(await getWallet(h, KEY)).toEqual({ balanceCents: 800, autoTopUp: null });
    expect(calls[0].auth).toBe(`Bearer ${KEY}`);
  });

  it("sets and clears the webhook", async () => {
    const { h, calls } = fake([{ status: 200, body: { webhook_url: "u", webhook_secret: "zn_whsec_abc" } }, { status: 204 }]);
    expect(await setWebhook(h, KEY, "https://app.test/hook")).toEqual({ secret: "zn_whsec_abc" });
    await clearWebhook(h, KEY);
    expect(calls.map((c) => `${c.method} ${c.url}`)).toEqual(["PUT https://zinc.test/webhooks/endpoint", "DELETE https://zinc.test/webhooks/endpoint"]);
    expect(calls[0].body).toEqual({ url: "https://app.test/hook" });
  });
});

describe("errors", () => {
  it("500 and network failure are unavailable", async () => {
    const { h } = fake([{ status: 500, body: {} }, new TypeError("fetch failed")]);
    await expect(getWallet(h, KEY)).rejects.toMatchObject({ kind: "unavailable", status: 500 });
    await expect(getWallet(h, KEY)).rejects.toMatchObject({ kind: "unavailable", status: 0 });
  });

  it("a timeout is unavailable", async () => {
    const f = ((_u: string, init: RequestInit) =>
      new Promise((_res, rej) => init.signal?.addEventListener("abort", () => rej(init.signal?.reason)))) as unknown as typeof fetch;
    const h: ZincHttp = { base: "https://zinc.test", timeoutMs: 10, fetch: f };
    await expect(getWallet(h, KEY)).rejects.toMatchObject({ kind: "unavailable" });
  });

  it("401 is unauthorized and carries the nested code", async () => {
    const { h } = fake([nestedErr(401, "invalid_api_key")]);
    await expect(getWallet(h, KEY)).rejects.toMatchObject({ kind: "unauthorized", status: 401, code: "invalid_api_key" });
  });

  it("a malformed body is rejected with no body text in the message", async () => {
    const { h } = fake([{ status: 200, raw: "<html>secret-body-text</html>" }, { status: 200, body: { nope: "secret-body-text" } }]);
    for (let i = 0; i < 2; i++) {
      const err = await getWallet(h, KEY).catch((e) => e);
      expect(err).toBeInstanceOf(ZincError);
      expect(err.kind).toBe("rejected");
      expect(err.message).not.toContain("secret-body-text");
    }
  });

  it("never puts the key in an error", async () => {
    const { h } = fake([nestedErr(400, "bad", { echo: KEY }), new Error(`boom ${KEY}`)]);
    for (let i = 0; i < 2; i++) {
      const err = await getWallet(h, KEY).catch((e) => e);
      expect(err).toBeInstanceOf(ZincError);
      expect(JSON.stringify({ m: err.message, s: err.stack, c: err.cause })).not.toContain(KEY);
    }
  });
});

describe("orders", () => {
  it("sends our order shape", async () => {
    const { h, calls } = fake([created]);
    expect(await createOrder(h, KEY, order)).toEqual({ providerOrderId: "zo_1" });
    expect(calls[0].body).toMatchObject({
      products: [{ url: order.productUrl, quantity: 1 }],
      max_price: 5000,
      is_gift: true,
      fulfillment: { gift: "best_effort" },
      gift_message: "Happy birthday",
      idempotency_key: "idem-1",
      metadata: { order_id: "order-1" },
      shipping_address: { first_name: "A", last_name: "B", address_line1: "1 Main", postal_code: "94043", country: "US", phone_number: "6505550100" },
    });
  });

  it("rejects an idempotency key over 36 characters without sending", async () => {
    const { h, calls } = fake([]);
    await expect(createOrder(h, KEY, { ...order, idempotencyKey: "x".repeat(37) })).rejects.toMatchObject({ kind: "rejected" });
    expect(calls).toHaveLength(0);
  });

  it("402 becomes insufficient", async () => {
    const { h } = fake([nestedErr(402, "insufficient_funds", { required: 5100, available: 300, short_by: 4800 })]);
    expect(await createOrder(h, KEY, order)).toEqual({ insufficient: { requiredCents: 5100, availableCents: 300 } });
  });

  it("409 already_exists becomes exists", async () => {
    const { h } = fake([nestedErr(409, "already_exists", { identifier: "idem-1" })]);
    expect(await createOrder(h, KEY, order)).toEqual({ exists: true });
  });

  it("other 4xx is rejected", async () => {
    const { h } = fake([nestedErr(422, "invalid_address")]);
    await expect(createOrder(h, KEY, order)).rejects.toMatchObject({ kind: "rejected", code: "invalid_address" });
  });

  // Zinc's sandbox answer to phone_number "5555550100" (2026-12-05), with the address shortened.
  const phone422 = {
    error: {
      code: "validation_error",
      message: "shipping_address: Invalid phone number: '5555550100'. Provide a valid US or international phone number.",
      details: { errors: [{ field: "shipping_address", message: "Invalid phone number: '5555550100'. Provide a valid US or international phone number.", type: "value_error" }] },
    },
    detail: [{ type: "value_error", loc: ["body", "shipping_address"], msg: "Value error, Invalid phone number: '5555550100'.", input: { phone_number: "5555550100" } }],
  };

  it("Zinc's 422 for a bad phone is a phone refusal, and its message and number are never kept", async () => {
    const { h } = fake([{ status: 422, body: phone422 }]);
    const err = await createOrder(h, KEY, order).catch((e: unknown) => e);
    expect(err).toMatchObject({ kind: "rejected", code: "validation_error", phoneRefused: true });
    expect(JSON.stringify(err) + String(err)).not.toMatch(/Invalid phone|5555550100/);
  });

  it.each([
    ["another field's validation_error", nestedErr(422, "validation_error", { errors: [{ field: "products", message: "At least one product is required" }] })],
    ["an address refusal", nestedErr(422, "invalid_shipping_address")],
    ["a phone message under another code", { status: 400, body: { error: { code: "bad_request", message: "Invalid phone number: '5555550100'." } } }],
    ["the words inside some other field's message", nestedErr(422, "validation_error", { errors: [{ field: "gift_message", message: "Too long: 'Invalid phone number: '1' haha'" }] })],
  ])("%s is not a phone refusal", async (_label, reply) => {
    const { h } = fake([reply]);
    await expect(createOrder(h, KEY, order)).rejects.toMatchObject({ kind: "rejected", phoneRefused: false });
  });

  it("finds an order by reference and maps its state", async () => {
    const list = (o: unknown[]) => ({ status: 200, body: { orders: o, total: o.length, limit: 10, offset: 0 } });
    const { h, calls } = fake([
      list([{ id: "zo_1", status: "pending", job_result: null }]),
      list([{ id: "zo_1", status: "order_placed", job_result: { success: true } }]),
      list([{ id: "zo_1", status: "order_failed", job_result: { success: false, error_type: "out_of_stock" } }]),
      list([]),
    ]);
    expect(await findOrderByReference(h, KEY, "order-1")).toEqual({ providerOrderId: "zo_1", status: "pending" });
    expect(await findOrderByReference(h, KEY, "order-1")).toEqual({ providerOrderId: "zo_1", status: "placed" });
    expect(await findOrderByReference(h, KEY, "order-1")).toEqual({ providerOrderId: "zo_1", status: "failed", errorType: "out_of_stock", failureCode: "out_of_stock" });
    expect(await findOrderByReference(h, KEY, "order-1")).toBeNull();
    expect(calls[0].url).toBe("https://zinc.test/orders?metadata_key=order_id&metadata_value=order-1");
  });

  it("carries a placed order's price components, and drops a malformed block", async () => {
    const list = (o: unknown[]) => ({ status: 200, body: { orders: o, total: o.length, limit: 10, offset: 0 } });
    const pc = { subtotal: 3955, tax: 346, shipping: 599, total: 4900, discount: 0, fees: 0, currency: "USD" };
    const { h } = fake([
      list([{ id: "zo_1", status: "order_placed", job_result: { success: true, price_components: pc } }]),
      list([{ id: "zo_1", status: "order_placed", job_result: { success: true, price_components: { total: "49.00" } } }]),
    ]);
    expect(await findOrderByReference(h, KEY, "order-1")).toEqual({
      providerOrderId: "zo_1",
      status: "placed",
      price: { subtotalCents: 3955, shippingCents: 599, taxCents: 346, totalCents: 4900 },
    });
    expect(await findOrderByReference(h, KEY, "order-1")).toEqual({ providerOrderId: "zo_1", status: "placed" });
  });

  // As Zinc's sandbox answers: once there's a job_result every field is sent, null when it has nothing to say.
  it("reads a reply whose job_result fields are null", async () => {
    const list = (o: unknown[]) => ({ status: 200, body: { orders: o, total: o.length, limit: 10, offset: 0 } });
    const pc = { subtotal: 4222, tax: 369, shipping: 599, discount: 0, fees: 0, total: 5190, currency: "USD", cart_items: null, line_items: null };
    const nulls = { error: null, error_type: null, error_details: null, estimated_delivery: null };
    const { h } = fake([
      list([{ id: "zo_1", status: "order_placed", job_result: { ...nulls, success: true, price_components: pc } }]),
      list([{ id: "zo_1", status: "order_failed", job_result: { ...nulls, success: false, error: "Product price exceeds maximum allowed price", error_type: "max_price_exceeded", price_components: null, merchant_order_ids: null } }]),
    ]);
    expect(await findOrderByReference(h, KEY, "order-1")).toEqual({
      providerOrderId: "zo_1",
      status: "placed",
      price: { subtotalCents: 4222, shippingCents: 599, taxCents: 369, totalCents: 5190 },
    });
    expect(await findOrderByReference(h, KEY, "order-1")).toEqual({ providerOrderId: "zo_1", status: "failed", errorType: "max_price_exceeded", failureCode: "max_price_exceeded" });
  });

  it("ALL-197 AC-6: a failed order's code is error_details.code, else error_type, only when it's a plain code; errorType stays error_type", async () => {
    const list = (o: unknown[]) => ({ status: 200, body: { orders: o, total: o.length, limit: 10, offset: 0 } });
    const failed = (jr: Record<string, unknown>) => list([{ id: "zo_1", status: "order_failed", job_result: { success: false, error: "This retailer is temporarily unavailable.", ...jr } }]);
    const { h } = fake([
      failed({ error_type: null, error_details: { code: "retailer_unavailable", message: "This retailer is temporarily unavailable." } }),
      failed({ error_type: "payment_failed", error_details: { code: "card_declined" } }),
      failed({ error_type: "Not A Code", error_details: { code: "This retailer is temporarily unavailable." } }),
    ]);
    expect(await findOrderByReference(h, KEY, "order-1")).toEqual({ providerOrderId: "zo_1", status: "failed", failureCode: "retailer_unavailable" });
    expect(await findOrderByReference(h, KEY, "order-1")).toEqual({ providerOrderId: "zo_1", status: "failed", errorType: "payment_failed", failureCode: "card_declined" });
    expect(await findOrderByReference(h, KEY, "order-1")).toEqual({ providerOrderId: "zo_1", status: "failed", errorType: "Not A Code" });
  });

  it("a lookup's unreadable 2xx is unavailable (we can't tell), not rejected", async () => {
    const { h } = fake([{ status: 200, body: { orders: "nope" } }, { status: 200, raw: "<html>" }]);
    await expect(findOrderByReference(h, KEY, "order-1")).rejects.toMatchObject({ kind: "unavailable" });
    await expect(findOrderByReference(h, KEY, "order-1")).rejects.toMatchObject({ kind: "unavailable" });
  });
});

describe("placeWithRetry", () => {
  const r = () => ({ attempts: 3, baseMs: 1000, sleep: vi.fn(async (...args: [number]) => void args), random: () => 0.5 });
  const empty = { status: 200, body: { orders: [], total: 0, limit: 10, offset: 0 } };
  const timeout = new Error("timeout");

  it("retries timeouts with the same key and backoff", async () => {
    const { h, calls } = fake([timeout, empty, timeout, empty, created]);
    const opts = r();
    expect(await placeWithRetry(h, KEY, order, opts)).toMatchObject({ providerOrderId: "zo_1" });
    const posts = calls.filter((c) => c.method === "POST");
    expect(posts).toHaveLength(3);
    expect(new Set(posts.map((p) => (p.body as { idempotency_key: string }).idempotency_key))).toEqual(new Set(["idem-1"]));
    expect(opts.sleep.mock.calls.map((c) => c[0])).toEqual([1000, 2000]);
  });

  it("returns the order when the lookup finds it", async () => {
    const { h, calls } = fake([timeout, { status: 200, body: { orders: [{ id: "zo_9", status: "pending", job_result: null }] } }]);
    expect(await placeWithRetry(h, KEY, order, r())).toMatchObject({ providerOrderId: "zo_9" });
    expect(calls.filter((c) => c.method === "POST")).toHaveLength(1);
  });

  it("looks up after a 409", async () => {
    const { h } = fake([nestedErr(409, "already_exists"), { status: 200, body: { orders: [{ id: "zo_9", status: "pending", job_result: null }] } }]);
    expect(await placeWithRetry(h, KEY, order, r())).toMatchObject({ providerOrderId: "zo_9" });
  });

  it("does not retry a 402", async () => {
    const { h, calls } = fake([nestedErr(402, "insufficient_funds", { required: 1, available: 0 })]);
    expect(await placeWithRetry(h, KEY, order, r())).toEqual({ insufficient: { requiredCents: 1, availableCents: 0 } });
    expect(calls).toHaveLength(1);
  });

  it("does not retry other 4xx", async () => {
    const { h, calls } = fake([nestedErr(422, "invalid_address")]);
    await expect(placeWithRetry(h, KEY, order, r())).rejects.toMatchObject({ kind: "rejected" });
    expect(calls).toHaveLength(1);
  });

  it("a 201 with an unreadable body is looked up, not resent", async () => {
    const { h, calls } = fake([{ status: 201, raw: '{"id": "zo_' }, { status: 200, body: { orders: [{ id: "zo_5", status: "pending", job_result: null }] } }]);
    expect(await placeWithRetry(h, KEY, order, r())).toMatchObject({ providerOrderId: "zo_5" });
    expect(calls.filter((c) => c.method === "POST")).toHaveLength(1);
  });

  // B1: once an attempt may have created the order, no later error may read as "nothing created".
  it("after a timeout, a lookup's garbage 2xx is unavailable, never rejected", async () => {
    const { h, calls } = fake([timeout, { status: 200, body: { nope: true } }, nestedErr(422, "invalid_address")]);
    await expect(placeWithRetry(h, KEY, order, r())).rejects.toMatchObject({ kind: "unavailable" });
    // Resends reuse the same idempotency key, so they can never make a second order.
    expect(new Set(calls.filter((c) => c.method === "POST").map((c) => (c.body as { idempotency_key: string }).idempotency_key))).toEqual(new Set(["idem-1"]));
  });

  it("after a timeout, a lookup's 4xx is unavailable, never rejected", async () => {
    const { h } = fake([timeout, nestedErr(400, "bad_request")]);
    await expect(placeWithRetry(h, KEY, order, r())).rejects.toMatchObject({ kind: "unavailable" });
  });

  it("after a timeout, a resend's 4xx or 401 is unavailable", async () => {
    const a = fake([timeout, empty, nestedErr(422, "invalid_address")]);
    await expect(placeWithRetry(a.h, KEY, order, r())).rejects.toMatchObject({ kind: "unavailable" });
    const b = fake([timeout, empty, nestedErr(401, "unauthorized")]);
    await expect(placeWithRetry(b.h, KEY, order, r())).rejects.toMatchObject({ kind: "unavailable" });
  });

  it("after a timeout, a resend's 402 is unavailable (the first try may exist)", async () => {
    const { h } = fake([timeout, empty, nestedErr(402, "insufficient_funds", { required: 1, available: 0 })]);
    await expect(placeWithRetry(h, KEY, order, r())).rejects.toMatchObject({ kind: "unavailable" });
  });

  it("after a 409, a lookup's 4xx is unavailable", async () => {
    const { h } = fake([nestedErr(409, "already_exists"), nestedErr(400, "bad_request")]);
    await expect(placeWithRetry(h, KEY, order, r())).rejects.toMatchObject({ kind: "unavailable" });
  });

  it("gives up as unavailable after the last attempt", async () => {
    const { h, calls } = fake([timeout, empty, timeout, empty, timeout]);
    await expect(placeWithRetry(h, KEY, order, r())).rejects.toMatchObject({ kind: "unavailable" });
    expect(calls.filter((c) => c.method === "POST")).toHaveLength(3);
  });
});

describe("signature", () => {
  const secret = "zn_whsec_test";
  const body = '{"event":"order.placed","order_id":"zo_1"}';
  const sig = createHmac("sha256", secret).update(body).digest("hex");

  it("accepts the right signature and rejects a one-byte change", () => {
    expect(verifySignature(body, sig, secret)).toBe(true);
    expect(verifySignature(body.replace("zo_1", "zo_2"), sig, secret)).toBe(false);
    expect(verifySignature(body, sig.slice(0, -1) + (sig.endsWith("0") ? "1" : "0"), secret)).toBe(false);
    expect(verifySignature(body, "", secret)).toBe(false);
    expect(verifySignature(body, null, secret)).toBe(false);
  });

  it("reads error_type from data on order.failed", () => {
    const e = parseEvent({ event: "order.failed", order_id: "zo_1", data: { error_type: "product_not_found", error: "x" } });
    expect(e).toMatchObject({ event: "order.failed", orderId: "zo_1", errorType: "product_not_found" });
  });

  it("reads a wallet event, which has no order id", () => {
    const e = parseEvent({ event: "wallet.auto_topup.succeeded", data: { amount_cents: 10000, status: "succeeded" } });
    expect(e).toMatchObject({ event: "wallet.auto_topup.succeeded" });
    expect(e.orderId).toBeUndefined();
  });

  it.each(["error_type", "error", "status", "amount_cents"])("an unexpected type in data.%s doesn't reject the event", (field) => {
    const e = parseEvent({ event: "order.failed", order_id: "zo_1", data: { [field]: { odd: true } } });
    expect(e).toMatchObject({ event: "order.failed", orderId: "zo_1" });
  });

  it.each(["error_type", "error", "status", "amount_cents"])("a null data.%s doesn't reject the event", (field) => {
    const e = parseEvent({ event: "order.failed", order_id: "zo_1", data: { [field]: null } });
    expect(e).toMatchObject({ event: "order.failed", orderId: "zo_1" });
  });

  it.each([
    ["order_id", { order_id: 12 }],
    ["timestamp", { timestamp: 1769000000 }],
  ])("still rejects a %s that isn't text: it decides which order, or which wallet event is newer", (_field, bad) => {
    expect(() => parseEvent({ event: "wallet.auto_topup.succeeded", ...bad })).toThrow();
  });

  it("parses events and rejects junk", () => {
    expect(parseEvent({ event: "order.placed", order_id: "zo_1" })).toMatchObject({ event: "order.placed", orderId: "zo_1" });
    expect(() => parseEvent({ nope: 1 })).toThrow();
  });
});
