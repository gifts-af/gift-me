// A fake Zinc HTTP API for tests against the real local database (E5: fake only what we don't own).
// Shared by purchase.test.ts and the round-engine-*.test.ts files.

// ─── fake Zinc ──────────────────────────────────────────────────────────────

export type Behavior = "ok" | "402" | "timeout" | { status: number; code: string; details?: unknown };
type Post = { ref: string; idem: string; maxPrice: number; url: string; city: string; key: string; body: Record<string, unknown> };

/** A lookup's answer. `offers` replaces the one default offer; `productId` and `handle` are what a details reply names. */
type FakeLookup = { priceCents: number; offers?: { offerId: string; priceCents: number }[]; productId?: string; handle?: string };

export class FakeZinc {
  balance = 100_000;
  /** Zinc's orders, by our reference (metadata.order_id). */
  orders = new Map<string, { id: string; status: string; job_result?: unknown; connect?: unknown }>();
  /** Behaviors by product URL, used in turn; the last one repeats. */
  plan = new Map<string, Behavior[]>();
  /** Prices by product URL: the check passes for these, and an order capped below its price fails. */
  products = new Map<string, { priceCents: number }>();
  /** Lookup answers by "retailer:productId", for the offers and product-details routes. */
  catalog = new Map<string, FakeLookup>();
  posts: Post[] = [];
  calls: string[] = [];
  /** Every request that reached Zinc, with the key it used. */
  requests: { method: string; path: string; key: string; body: Record<string, unknown> | null; ref: string | null }[] = [];
  /** When set, POSTs wait on it (to hold a lease open). */
  gate: Promise<void> | null = null;
  onPost: (() => void) | null = null;
  /** When set, every order lookup (GET /orders and GET /orders/<id>) answers with this status, like Zinc being down. */
  lookupStatus: number | null = null;

  private next(url: string): Behavior {
    const list = this.plan.get(url);
    if (!list?.length) return "ok";
    return list.length > 1 ? list.shift()! : list[0];
  }

  /** Only our own test users' keys work; anyone else's rows in the shared database get a 401. */
  constructor(private known: (key: string) => boolean) {}

  fetch = (async (input: string, init?: RequestInit) => {
    const u = new URL(input);
    const method = init?.method ?? "GET";
    const auth = String((init?.headers as Record<string, string> | undefined)?.Authorization ?? "").replace("Bearer ", "");
    if (!this.known(auth)) return new Response(JSON.stringify({ error: { code: "unauthorized" } }), { status: 401 });
    this.calls.push(`${method} ${u.pathname}`);
    this.requests.push({ method, path: u.pathname, key: auth, body: init?.body ? JSON.parse(String(init.body)) : null, ref: u.searchParams.get("metadata_value") });
    const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status });
    if (method === "GET" && u.pathname === "/wallet/me") return json(200, { spendable_balance: this.balance });
    if (method === "GET" && u.pathname.startsWith("/orders") && this.lookupStatus !== null) {
      return json(this.lookupStatus, { error: { code: "internal_error" } });
    }
    if (method === "GET" && u.pathname === "/orders") {
      const o = this.orders.get(u.searchParams.get("metadata_value") ?? "");
      return json(200, { orders: o ? [o] : [] });
    }
    // Get Order by Zinc's id: the order with the reference we sent in metadata.
    const one = /^\/orders\/([^/]+)$/.exec(u.pathname);
    if (method === "GET" && one) {
      const id = decodeURIComponent(one[1]);
      const hit = [...this.orders.entries()].find(([, o]) => o.id === id);
      if (!hit) return json(404, { error: { code: "order_not_found" } });
      return json(200, { ...hit[1], metadata: { order_id: hit[0] } });
    }
    if (method === "GET" && u.pathname === "/retailers/check") {
      return json(200, { orderable: this.products.has(u.searchParams.get("url") ?? "") });
    }
    const lookup = /^\/products\/([^/]+)(\/offers)?$/.exec(u.pathname);
    if (method === "GET" && lookup) {
      const id = decodeURIComponent(lookup[1]);
      const p = this.catalog.get(`${u.searchParams.get("retailer")}:${id}`);
      if (!p) return json(404, { error: { code: "product_not_found" } });
      if (lookup[2]) {
        return json(200, {
          status: "completed",
          offers: (p.offers ?? [{ offerId: `off_${id}`, priceCents: p.priceCents }]).map((o, i) => ({
            offer_id: o.offerId,
            price: o.priceCents,
            available: true,
            condition: "New",
            buy_box_winner: i === 0,
            seller: { name: "Fake seller", first_party: false },
            handling_days: { min: 0, max: 1 },
            shipping_options: [{ price: 0, delivery_days: { min: 2, max: 4 } }],
          })),
        });
      }
      return json(200, { status: "completed", product_id: p.productId ?? id, handle: p.handle, title: `Product ${id}`, price: p.priceCents, available: true });
    }
    if (method === "POST" && u.pathname === "/orders") {
      const body = JSON.parse(String(init?.body));
      const key = auth;
      const ref = body.metadata.order_id as string;
      const url = body.products[0].url as string;
      this.posts.push({ ref, idem: body.idempotency_key, maxPrice: body.max_price, url, city: body.shipping_address.city, key, body });
      this.onPost?.();
      if (this.gate) await this.gate;
      // Like Zinc: the order is taken, then fails at checkout when the price is above max_price.
      const price = this.products.get(url)?.priceCents;
      if (price !== undefined && body.max_price < price) {
        const id = `zn_${this.orders.size + 1}_${ref.slice(0, 8)}`;
        this.orders.set(ref, { id, status: "order_failed", job_result: { success: false, error_type: "max_price_exceeded", error_details: null, price_components: null, estimated_delivery: null, merchant_order_ids: null } });
        return json(200, { id });
      }
      const b = this.next(url);
      if (b === "timeout") throw new TypeError("network down");
      if (b === "402") {
        return json(402, { error: { code: "insufficient_funds", details: { required: body.max_price + 100, available: this.balance } } });
      }
      if (b !== "ok") return json(b.status, { error: { code: b.code, ...(b.details === undefined ? {} : { message: "Invalid request parameters", details: b.details }) } });
      const id = `zn_${this.orders.size + 1}_${ref.slice(0, 8)}`;
      this.orders.set(ref, { id, status: "processing" });
      return json(200, { id });
    }
    return json(404, { error: { code: "not_found" } });
  }) as unknown as typeof fetch;
}

