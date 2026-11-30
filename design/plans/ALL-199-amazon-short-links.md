# ALL-199 Add a gift from an Amazon short link: Spec and Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task by task.

**Goal:** pasting a US Amazon short link (`a.co/d/…` or `amzn.to/…`) into Get > My list > Paste a link adds the gift exactly as pasting its full `amazon.com/dp/…` address does.

**Links:** [ALL-199](https://linear.app/allens-forever/issue/ALL-199/add-a-gift-from-an-amazon-short-link-aco-amznto). Decisions: T108 (this), planning 50 and T52 (our server already reads store pages), T23, E3, E6, E7. Scope-freeze exception: Jim, 2026-11-30.

## Spec: what it does

### Who it's for and what they can do

1. **Paste what the Amazon app gives me:** as a list owner sharing from the Amazon app on my phone, I can paste the `a.co` link it gives me and get the gift, without opening the link and copying the long address.

### Acceptance criteria

| # | Given | When | Then |
|---|---|---|---|
| AC-1 | A signed-in list owner on My list | They paste `https://a.co/d/04EK2Bw1` and tap Add | The result is the same as pasting the address it points to: same product ID, photo and name (and the Zinc lookup when that's on), price to type if unknown. The saved link is `https://www.amazon.com/dp/<ASIN>`, never the short link. |
| AC-2 | Same | They paste an `amzn.to` link, or an `a.co` link typed without `https://` or pasted with a trailing newline or zero-width space | Same as AC-1. An `amzn.eu` or `amzn.asia` link (another country's Amazon) gets today's message with no request: the PRD is US only. |
| AC-3 | The short-link host times out, errors, answers without a redirect, or redirects to anything but `amazon.com` (or a subdomain of it) | They paste it | They see today's short-link message, nothing is added, and the typed URL stays in the box. |
| AC-4 | Any host other than `a.co` and `amzn.to` | The server action is called with it directly (by POST) | It is refused with no request made. |
| AC-5 | `amazon_short_link_enabled` = 0, or the setting rows are missing | They paste a short link | Today's message, no request made. |
| AC-6 | A signed-in person's expansion, from the settings read on | It runs | One event, `lists.short_link_expanded`, with `user_id`, `outcome` (`ok`, `off`, `bad_url`, `not_redirect`, `not_amazon`, `timeout`, `network`, or `settings_missing`) and `ms`, and nothing else: never the short link or the address. A signed-out call logs nothing. |
| AC-7 | Production | A real `a.co` link, and a real `amzn.to` link, are pasted on giftsaf.com | The right product is added for each. |
| AC-8 | A guest (no account) | They paste a short link | Today's message, as now: the action is signed-in only, like the other lookups. |

### Out of scope

- Short links from other stores (Walmart, Target). None were asked for.
- `amzn.eu` and `amzn.asia` (non-US Amazon): the PRD is US only. They keep today's message.
- A per-person rate limit on expansions: parked in `planning/ideas.md` under the scope freeze.
- The extension, which reads the page the person is on and never sees a short link.
- Give's list-link and capture fields. Only Paste a link on My list changes.

### Facts checked

- `amzn.eu` and `amzn.asia` expand to `amazon.de` and others, and the existing flow would save that host and spend a Zinc lookup on a non-US product (review S1).
- `GET https://a.co/d/04EK2Bw1` (no redirect following) answers `301` with `Location: https://www.amazon.com/dp/B0FLDP8Y5W?psc=1&ref=…&social_share=…`, on 2026-11-30. **`HEAD` answers 404**, so the request is a `GET` whose body is discarded unread.

## What was decided, and why

| Question | Answer | Why |
|---|---|---|
| Where does the expansion run? | A server action, `expandShortLink(url)`, in `modules/lists/actions/short-link.ts`, with the logic in `lib/short-link.ts` taking fetch, settings and logger as arguments. | The browser can't read a cross-site redirect. Same shape as `store-page.ts` and `amazon-lookup.ts` (E3). |
| When does the panel call it? | Only when `lookupProductLink` returns the `SHORT_LINK` error, which now also carries the cleaned link (`shortLink`: scheme added, stray characters gone) that the panel sends. On success it runs `lookupProductLink` again on the full address and continues down the normal path. | It adds no new detection rule and reuses everything after it, including the Zinc lookup and tracking-tag removal. |
| How many hops? | One, with the response body cancelled unread. The answer must be `https://amazon.com` or a subdomain of it. | Amazon answers in one hop. One request on a fixed host list needs none of `store-page-fetch`'s address checks. Only US: a non-US ASIN would waste a paid Zinc lookup (PRD: US only). |
| Settings | `amazon_short_link_enabled` (1) and `amazon_short_link_timeout_ms` (3000), new `app_settings` rows. | T23, E7. 3 s covers a one-hop redirect with room to spare; if it's too short, the person just sees today's message. |
| Ship order | One PR. | If the code deploys before `migrate` adds the rows, `appSettingInt` throws, the panel catches it and shows today's message. Nothing breaks, and a test covers it. |
| Guests | Not offered, as with the other lookups. | Only signed-in people can make our server send requests (planning 50). |

## Principles check

- **Simplest version?** No redirect chains, no address checks beyond the fixed host list, no caching, no new UI.
- **Hard-coded values?** Two settings rows. The two US short hosts are a fixed rule, like the existing `SHORT_LINK_HOST_RE`, and not tunable.
- **Product boundaries?** Within `modules/lists` and `@gifts-af/core`'s `isAmazonHost`.
- **New personal data?** None. The event carries `user_id`, `outcome` and `ms` only.
- **Docs and decisions:** T108 (reworded to cite planning 50, not 49), `design/technical-design.md` (lists lookup line), `design/operations.md` (the off switch), `README.md`'s lookup paragraph if it describes short links.

## Plan

**Architecture:** `lib/short-link.ts` exports `expandAmazonShortLink(input, settings, deps)`, which returns `{ ok: true, url } | { ok: false, reason }`. The server action builds its inputs and checks sign-in. `AddGiftPanel` gets an optional `expandShortLink` prop (passed by `GiftApp` for signed-in people only). On a `SHORT_LINK` result it calls the prop and, if that's ok, re-runs `lookupProductLink(full)`.

**Tech stack:** Next server action, Vitest, pgTAP, Playwright.

### Task 1: settings rows (AC-5)

- [ ] Add `'amazon_short_link_enabled', 'amazon_short_link_timeout_ms'` to the expected keys in `supabase/tests/app_settings.test.sql`, and run `pnpm db:test` to see it fail.
- [ ] Migration `supabase/migrations/<ts>_amazon_short_link.sql` inserts both rows with descriptions. Run `pnpm db:test` to see it pass. Regenerate types and the database map if they change.
- [ ] Commit.

### Task 2: `expandAmazonShortLink` (AC-1–AC-6)

Tests in `modules/lists/lib/__tests__/short-link.test.ts`, with a fake fetch (Amazon is mocked, E5):

- An a.co 301 to `https://www.amazon.com/dp/B0FLDP8Y5W?ref=x` gives `{ok:true, url}`, after exactly one GET with `redirect: "manual"`, and the response body is cancelled.
- `amzn.to` works. Hosts are case-insensitive, and `http:` is upgraded to `https:`.
- Refused with zero fetches (`bad_url`): `amzn.eu`, `amzn.asia`, `evil.com`, `a.co.evil.com`, `a.co.` (trailing dot), `amazon.com`, a non-http scheme, credentials, a non-default port, and a non-string.
- `enabled: false` gives `off`, with zero fetches.
- A 200 or 404 gives `not_redirect`, with the body cancelled.
- A 301 to `https://evil.com/`, `https://www.amazon.de/dp/X`, `https://a.co/x`, `http://www.amazon.com/dp/X` (not https), or with no Location gives `not_amazon`. A relative Location resolves against the short link, then fails the same check.
- A fetch that never answers gives `timeout` after `timeoutMs` (fake timers), and a fetch that throws gives `network`.
- Each call logs exactly one `lists.short_link_expanded` with keys `user_id`, `outcome` and `ms`, and no logged value contains `a.co` or `amazon`.

Then implement it and commit.

### Task 3: `lookupProductLink` hands back the cleaned short link (AC-2)

In `product-link.ts`, the `SHORT_LINK` error carries `shortLink: url.href` (after `normalizeUrl`). Tests: `a.co/d/x` with no scheme, `" https://a.co/d/x\n"` and a zero-width space all return `shortLink: "https://a.co/d/x"`. Also fix the stale comment that cites decision 49. The message stays word for word as today, including when expansion fails (Jim, 2026-11-30).

### Task 4: server action `expandShortLink`, tested on local Supabase (AC-4, AC-5, AC-6, AC-8)

`modules/lists/actions/short-link.ts`: it rejects a non-string or a URL longer than 2048 characters, returns `signed_out` with no user, reads both settings (a throw is logged as `settings_missing` and returned as `{ok:false}`), and calls `expandAmazonShortLink` with the real `fetch` and `logEvent`.

Test `modules/lists/__tests__/short-link-db.test.ts`, modelled on `amazon-lookup-db.test.ts`: real local Supabase, with `fetch` stubbed for `a.co` and `amzn.to` only.

- Signed out: `signed_out`, with zero Amazon fetches.
- Signed in, with a 301: `{ok:true, url}`.
- Setting off (set to 0 by the admin client, then restored): `off`, with zero fetches.
- Setting row missing (deleted, then restored): `{ok:false}` with zero fetches, and a `settings_missing` event.
- `evil.com`: `bad_url`, with zero fetches.

### Task 5: panel and GiftApp (AC-1, AC-3, AC-5, AC-8)

Component tests in the `add-gift-panel` tests (the action is faked here, with the real-thing test in Task 4, per T67):

- Pasting `a.co/d/x` (no scheme), with `expandShortLink` called with `https://a.co/d/x` and resolving `{ok:true, url: "https://www.amazon.com/dp/B0FLDP8Y5W?ref=y"}`, ends with the same draft as pasting `https://www.amazon.com/dp/B0FLDP8Y5W`: productUrl `https://www.amazon.com/dp/B0FLDP8Y5W`, with the asin set. `lookUpAmazon` is called with that ASIN when given.
- `expandShortLink` resolving `{ok:false}` or throwing shows the short-link message, and the URL field keeps its text.
- With no `expandShortLink` (a guest), the message shows and nothing is called.
- A superseded request (paste A, then B) never applies A's result.

`GiftApp` passes `expandShortLink={isGuest ? undefined : expandShortLink}`. Commit.

### Task 6: docs

- No browser journey (review S4): the new paths are the server action, which Task 4 covers on the real database, and the panel, which Task 5 covers. Amazon can't be reached from CI, and a journey could only re-check today's message. The real redirect is the live check (AC-7) and the localhost demo.
- Update `design/technical-design.md` (lists lookups), `design/operations.md` (off switch, and this plan in Workspace layout), and `planning/ideas.md` (rate-limit line). Commit.

## Before coding: consistency check

- [x] Every acceptance criterion maps to a task and a test (AC-7 is the live check).
- [x] Every task traces back to a story or criterion.
- [x] No open questions are left.
- [x] Adversarial review of spec and plan, run together because the change is small: 2 blockers and 4 should-fix items, all taken (2026-11-30). The owner decision (US only) follows the PRD's US-only rule.
- [x] PR review (#242): no blockers. Changes taken: an event `host` field, `settings_error` kept apart from `settings_missing`, only amazon.com/www/smile accepted with http upgraded to https, and an `amzn.to` paste added to the live check.

## Review focus

1. **The server reaching other hosts** (Task 2's refusal tests): the host check is an exact match on the parsed hostname, never a regex on the raw string, and the answer must be `https` on `amazon.com`.
2. **The short link leaking into a log or the saved gift** (Task 2's log test, Task 5's productUrl assertion).
3. **A missing setting during rollout** (Task 4's missing-row test and Task 5's throw test).
4. **Out-of-order lookups** (Task 5's supersede test).
5. **Zinc spend:** an expanded link costs the same one Zinc lookup as a pasted full link, counted in the same daily allowance, with no extra calls.
