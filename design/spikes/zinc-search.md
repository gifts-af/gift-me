# Spike: Zinc's cross-store search for AI ideas (ALL-225 step 2)

**Answer first:** it can be done, but **not yet**. For stores other than Amazon and Walmart, nothing confirms a find's price, stock, condition or delivery time before we order it. Only about 5% of list gifts come from those stores, and the Walmart fallback that shipped today (T124) may already close most of the gap.

**Recommendation:**
1. Watch a week of `walmart_finds` on `ideas.run`.
2. If ideas still miss often, build a narrow version: Lowe's, Home Depot and Chewy, plus Best Buy only if its product check works.
3. Re-check each find through Zinc's product endpoint before saving it, and drop any store where that check can't confirm a price.

**Sources (2026-12-07):**
- Zinc's v2 docs.
- One test-mode `/search` call. Its data is synthetic, so real coverage and prices are **[Verify]**.
- Zinc's free keyless store list (`GET /retailers`) and store check (`GET /retailers/check`).
- A read of our code and production data.
- A fresh adversarial review, with its findings folded in.

## What `/search` is

`GET https://api.zinc.com/search?q=…` is a **beta** search across 14 stores, plus Etsy and named Shopify stores ([docs](https://www.zinc.com/docs/v2/api-reference/search/cross-retailer.md)).

| | |
|---|---|
| Parameters | `q` (required), `retailer` (repeatable, the only filter), `min_price` / `max_price` (cents; with a max, results with no known price are dropped), `sort`, `limit` 1–50. No pagination. |
| Each result | `url`, `retailer`, `product_id` (may be null), `title`, `brand`, `price` (cents), `available` (often null), `free_shipping` (true or null, never false), `image`, `stars`, `num_reviews`, `has_variants` (Etsy only) |
| Not in it | Delivery days, shipping cost, seller, condition |
| Cost | 1¢ per call, whatever the `limit` |
| Caveats | Prices can lag the store's page. **Used or marketplace listings may appear**, and there's no condition filter. Costco returns nothing and Newegg little. To verify a hit, Zinc says to pass `product_id` and `retailer` to the product endpoints (1¢). |

The test-mode call returned HTTP 200 in 0.2 s, with 24 synthetic results across all 14 stores.

## Which stores Zinc will order from

From the free keyless `GET /retailers` (2026-12-07). `support` is how much evidence Zinc has that ordering works.

| Store | Zinc support | Guest checkout | Free shipping from |
|---|---|---|---|
| Amazon | verified | yes | $35 |
| Lowe's | verified | yes | $45 |
| Walmart | active | yes | $35 |
| Best Buy | active | yes | $35; its product endpoint returns 400 (T82) |
| Home Depot | active | yes | $45 |
| Chewy | active | yes | none listed |
| Macy's | observed | yes | $49 |
| Wayfair | observed | yes | $35 |
| Target | **unsupported**: `/retailers/check` says Zinc won't order from it | | |
| Kohl's, Staples, B&H, Newegg, Costco | not listed | | |

Both store calls work without a key; Zinc publishes no price or rate limit for them. Calling without a key doesn't touch E3, since no secret is sent.

## What protects the buyer today

- **Goods cap:** the Zinc order carries `max_price` as a cap on **goods**. "Zinc adds the margin and fees on top" (`zinc/orders.ts:79`).
- **Charge cap:** the full charge is held to `max_charge_cents` by the T56 caps (`purchase/place.ts:80-143`).
- **Shipping:** Zinc's create-order page says paid shipping counts toward `max_price`. A price rise, or shipping above our estimate, fails the order; it isn't charged.
- **Result:** no path to an overcharge was found.

**The gaps for a store with no live check:**
- **Condition and options:** the search can return used or marketplace listings. Amazon and Walmart keep new items only (`pickOffer`); a search hit has no such check. What Zinc does with a product that needs a size or colour is unknown.
- **Failure reasons:** `failureTypeFor` (`purchase/card-codes.ts:41`) maps only `max_price_exceeded` and `out_of_stock`.
  - Zinc v2's `product_out_of_stock`, `product_unavailable`, `product_variant_unavailable`, `gift_option_unavailable` and `guest_checkout_not_supported` all land as a plain `failed`. The buyer is emailed, but without the reason or a next step. (Since fixed by #336 and T127: all but the last two now read "isn't available any more" with Choose another gift.)
  - The same mismatch already hits Amazon orders today (for example `shipping_address_invalid`), so it's worth fixing on its own.
- **Delivery:** there are no delivery days. "Arrives by" and "usually arrives by" (`notify/templates.ts:267, 374`) would show our estimate as fact. List gifts from stores we can only check (T82) are already labelled "Price from their list"; these finds would need an "estimated" label like it.
- **Re-check button:** "Check today's price" returns `no_live_price` for these stores (`purchase/replace.ts:231`), unless the product endpoint works for them.
- **Gift wrap (no gap):** every order already sends `is_gift` with `fulfillment.gift: "best_effort"` (`zinc/orders.ts:51-52`).

## How it would fit our code

- **Where:** the Walmart step in `ideas/run.ts`.
  - Only when Walmart's search **has no brand hit**, call `/search` once with `retailer=` set to the allowed stores, then run the same brand match (`matchHit`).
  - Don't fall back on a Walmart error. Walmart's offers call can fail after its search, which would make five Zinc calls in a row and go past `tick_deadline_ms`.
- **Re-check before keeping a find:** a 1¢ `/products/{id}` call for live price and stock. It's needed for safety, and it also makes "Check today's price" work later.
  - Drop a hit if the check fails, if there's no `product_id`, if it isn't in stock, or if its title reads as used, refurbished or renewed.
  - Drop the store if its product endpoint gives 400 (Best Buy, T82).
- **Time:** a find is then four Zinc calls in a row (Amazon search, Walmart search, `/search`, product check), one more than today. Count it in `ideaRunWorstMs` and `idea_topup_min_ms`. At 15 s per call, the margin under `tick_deadline_ms` falls from 29 s to about 14 s. **[Verify]** that arithmetic with the production settings before building.
- **Judging:** turn the checked hit into an offer and use the existing `judgeCandidate` (exclusions, budget with tax and card fees, arrival against the ship-by deadline).
  - Shipping is 0 at or above the store's free-shipping minimum from `/retailers`, and a flat estimate below it.
  - Delivery days come from settings, so a near date fails as `late`. That gives the owner's "only when far enough out" rule for free.
- **Saving:** `retailer` is Zinc's store name and `product_url` is the hit's `url`. A hit with no `product_id` is dropped, which also avoids the exclusion-key collision.
- **Photos:** the hit's `image`. T125's free page read only builds links for Amazon and Walmart; extending it is a separate change.
- **Settings** (`app_settings` values are jsonb; T23, E7):
  - `idea_cross_store_enabled`: the off switch, 0 by default.
  - `idea_cross_store_retailers`: the allow-list. A missing row or an empty list means none.
  - `cross_store_delivery_days`: one default, 14, like `planning_delivery_days` on production.
  - `cross_store_delivery_margin_days`: 2.
  - `cross_store_shipping_estimate_cents`: 699.
  - Per-store overrides only once a store proves slower.
- **Failure codes:** map Zinc v2's codes in `failureTypeFor`, with tests (E5). Worth doing anyway.
- **Labels:** "Arrives by about …" for estimated dates, and proper store names in `storeLabel`.
- **Decisions:** this widens T124 (AI ideas beyond Amazon and Walmart) and T125 (photos). It needs a new T# that names both.

## Production data (2026-12-07)

- 71 AI ideas generated, all Amazon. Orders: 6 Amazon list gifts, 2 Amazon ideas, 1 razer.com list gift.
- List gifts at stores this search covers: 14 of 256 (Target 4, Best Buy 3, Macy's 3, Home Depot 2, Costco 2; Walmart 0).
- On Dec 7, 4 of 8 searched ideas missed Amazon. The Walmart fallback hasn't had a production run yet.
- `planning_delivery_days` is 14 on production; the seed migration's 7 was changed.

## Risks if built

| Risk | Guard |
|---|---|
| Price rose since the search | Product check before saving; the order cap; failure email with the reason (after the code mapping) |
| Used or wrong item | Stock and title check; product check; **[Verify]** what Zinc does with a product that needs a size or colour |
| Slower than estimated | Margin; only offered when the occasion is far out; "about" wording |
| Shipping above the estimate | Store's free-shipping minimum from `/retailers`; estimate setting; the cap fails the order instead of overcharging |
| Beta endpoint changes or goes down | Counts as not found; off switch |

## Decisions for the owner

**Owner agreed to all four, 2026-12-07 (T126).**

1. Wait about a week for Walmart fallback data before building? **Pick: yes.**
2. If built, use only stores Zinc marks verified or active: Lowe's, Home Depot, Chewy, plus Best Buy if its product check works. Leave out Macy's and Wayfair, which are only observed? **Pick: yes.**
3. Re-check every find's price and stock through Zinc's product endpoint (1¢ more), and leave out any store where that check doesn't work? **Pick: yes.**
4. Separately and now: map Zinc's newer failure codes so buyers get the real reason (out of stock, unavailable, bad address)? This affects Amazon orders today. **Pick: yes, as an ALL-000 fix.**
