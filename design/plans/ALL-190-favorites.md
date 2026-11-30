# ALL-190 Favorites and sorting on a list: Spec and Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task by task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** a list owner can star up to 3 gifts as favorites, and friends viewing the list see those first, can sort by price, and see claimed gifts at the bottom. On My list, favorites are tinted but don't move.

**Links:** [ALL-190](https://linear.app/allens-forever/issue/ALL-190). Planning decision 39 (the owner never sees claims). Scope freeze exception made by Jim, 2026-11-30.

## Spec: what it does

**Why:** friends asked for better ways to know a person's top picks and which gifts fit their budget (Jim, 2026-11-30). Favorites are **display only**. The concierge doesn't read them.

### Who it's for and what they can do

1. **Star favorites:** as a list owner, I can star from 0 to 3 gifts on My list, so friends know which ones I want most. Starring is optional. A list with no favorites works and looks exactly as it does today.
2. **See favorites first:** as a friend, I see starred gifts at the top of the list with a faint yellow tint, so they're easy to spot. As the owner, I see the tint on My list, but my gifts stay in the order I keep them in.
3. **Sort by price:** as a friend viewing a list, I can switch the order from Default to Price (low to high or high to low), so I can find gifts that fit my budget.
4. **Claimed gifts last:** as a friend, I see claimed gifts at the bottom of the list, so the ones still available come first.

### How the list is ordered

On a friend's view, the list has two groups: **unclaimed** first, then **claimed**. A gift counts as claimed when the page shows it as claimed: it has a claim, or this friend has just bought it and the page already shows "Claimed by you" before the refresh arrives. The chosen sort applies inside each group:

| Sort | Inside each group |
|---|---|
| **Default** | Favorites first (in the list's own order), then the rest in the list's own order |
| **Price: low to high** | By price, cheapest first. Equal prices keep the list's own order. Favorites aren't pulled up but keep their tint. |
| **Price: high to low** | By price, most expensive first. Equal prices keep the list's own order. |

"The list's own order" is the saved order (`list_items.position`), the order shown today. **Sorting only changes what's drawn.** It never writes `position`, and the list the page saves (and that Undo restores into) stays in the list's own order. A gift added from the extension or through "Add to mine" goes to the top of the list's own order as today, so under Default it lands just below the favorites. That's intended.

**My list** (the owner's own page) always shows the list's own order. Favorites are tinted but not moved, and there's no sort control (Jim, 2026-11-30).

The owner opening **their own share link** sees what friends see, with the sort control, except that the owner never sees claims (decision 39), so there's only one group. Nothing in the owner's ordering may change when a gift is claimed, or the owner could work out what's been claimed.

### What it looks like

```
┌──────────────────┐  ┌──────────────────┐
│ ★            [×] │  │ ☆            [×] │   ★ starred (filled, tile tinted yellow)
│   [ photo ]      │  │   [ photo ]      │   ☆ not starred (outline)
│ Lego set         │  │ Socks            │   × remove (owner only, as today)
│ $49.99           │  │ $12.00           │
└──────────────────┘  └──────────────────┘

Friend's view, above the list:   Sort: [ Default ▾ ]   (Default · Price: low to high · Price: high to low)
```

- **Owner (My list):** a star button sits in the tile's top-left corner, the × stays top-right. Tapping toggles the favorite. When the limit (3) is reached, the other stars are disabled and a short note says "You can star up to 3." Un-starring one enables them again. If a list somehow holds more than 3 (two tabs starring at once), all of them show as favorites and new stars stay disabled until it's back under the limit.
- **Gifts that move under your finger:** starring doesn't move anything on My list. On a friend's view, a claimed gift moves as soon as the claim saves; the dialog's backdrop covers the list while it's open. Un-claiming is a button on the card, so that gift moves straight away and the move is announced.
- **Friend (shared list):** a starred tile shows a filled star in the corner, not a button, plus the tint. The sort control sits above the list.
- **Tint:** a faint yellow background on the starred tile, readable in light and dark mode, with text still at 4.5:1 contrast.
- **Screen readers:** the owner's button says "Mark Lego set as a favorite" or "Remove Lego set from favorites", with `aria-pressed`. A friend's star is announced as "Favorite".

### Acceptance criteria

| # | Given | When | Then |
|---|---|---|---|
| AC-1 | An owner's list with no favorites | They open My list | Every gift shows an outline star; the list order and look are unchanged from today |
| AC-2 | An owner's list | They star a gift | It's tinted, stays where it is on My list, and stays a favorite after a reload and on another device |
| AC-3 | A gift that's starred | The owner un-stars it | The tint goes; it still hasn't moved |
| AC-4 | 3 gifts starred | The owner looks at the other gifts | Their stars are disabled and the "up to 3" note shows |
| AC-5 | A save that sends no `favorite` key (a tab from before the deploy, or after a rollback) | It reaches the database | Each gift keeps the favorite it had; a save that sends the key sets it; the save's answer includes each gift's `favorite`, so stars don't blank after saving |
| AC-6 | A shared list with favorites | A friend opens it, signed in or not, on Default | Favorites are first and tinted, each shows a filled star, and no star is clickable |
| AC-7 | A shared list | A friend picks Price: low to high, then high to low | Gifts sort by price in that direction; equal prices keep the list's own order; favorites stay tinted |
| AC-8 | A shared list with a claimed gift (including a favorite) | A friend views it, on any sort | Claimed gifts are below every unclaimed gift, sorted among themselves by the same rule |
| AC-9 | A friend claims, buys or un-claims a gift on the page | The claim changes | The gift moves to its new group without a reload; an un-claimed gift's move is announced to screen readers ("{name} is back with the unclaimed gifts") |
| AC-10 | The owner has favorites | A friend claims one of the owner's gifts | The owner's order, on My list (the list's own order) and on their own share link (favorites first), is the same before and after the claim (decision 39) |
| AC-11 | A friend has picked a sort | They reload or come back | The sort is back to Default |
| AC-12 | Any of the above | At 320 px and on desktop, light and dark | The star, × and sort control fit and work; the tint is visible and text passes contrast |

### Out of scope

- The concierge using favorites (display only, Jim 2026-11-30).
- Starring from the browser extension or the add-from-link flow. New gifts start unstarred.
- Copying favorites when a friend adds a gift to their own list ("Add to mine").
- Remembering a friend's sort choice.
- Dragging to reorder.
- Stars on a guest's My list (signed out, not saved). Their list can't be shared yet, so nobody would see a favorite; the star appears once they sign in.

### Open questions

None. Settled below.

## What was decided, and why

| Question | Answer | Why |
|---|---|---|
| How many favorites? | 0 to 3, optional | Jim, 2026-11-30. Replaces the ticket's earlier "one" |
| Does the concierge use them? | No, display only | Jim, 2026-11-30 |
| Price sort and favorites | Price ignores favorites for order; tint stays | Jim: "price will simply sort by price" |
| Where do claimed gifts go? | Bottom, for friends only, same sort inside | Jim, 2026-11-30. Owner never sees claims (decision 39) |
| Is the sort remembered? | No, Default each visit | [Claude's call], confirmed by Jim |
| A 4th star | Other stars disabled with a note | [Claude's call], confirmed by Jim |
| Do favorites move on My list? | No: tinted only, list's own order. Friends' views (and the owner's own share link) put them first | Jim, 2026-11-30 |
| How it's stored | A `favorite` yes/no on each gift, saved with the list through `save_list_checked`, following the note column's rules (`20261130230000_list_item_note.sql`) | Jim picked option 1 of 3. Moving starred gifts in `position` loses their spot when un-starred; a separate table adds a second write path beside the version-checked save (T74) |
| Where the limit of 3 is enforced | The screen only, not the database | [Claude's call] from the spec review. Favorites are display only, so too many hurts nobody. A database limit would leave a second tab unable to save anything after a merge gave it 4 stars (scope freeze rule 2: don't build for rare cases) |
| Where the number 3 lives | `app_settings` row `list_max_favorites` = 3, read the way `list_max_items` is | T23 and its `list_max_items` precedent |
| Can guests star? | No: the star shows only on a saved, signed-in My list | [Claude's call] from the plan review. A guest's list can't be shared, and guests can't read settings |
| A $0 gift under price sort | Sorts as $0 (cheapest) | [Claude's call]: prices are never null |

## Principles check

- **Simplest version?** One column, carried by the existing save and share-read functions. One pure sort function used by both views. No saved sort preference, no new endpoint.
- **Hard-coded values?** `list_max_favorites` in `app_settings` (T23). The "up to 3" note reads it.
- **Product boundaries?** Lists module only.
- **New personal data?** None. A yes/no on a gift.
- **Off switch (E7, E9):** display only and no money moves; rollback is a Vercel instant rollback, and a missing `favorite` key keeps what's saved, so an older deploy doesn't wipe stars. The new column is additive (expand only).
- **How we'll see it working on production (E9):** a saved query counting lists with at least one favorite (in `design/operations.md`), plus the live check of starring and sorting on giftsaf.com.
- **Docs and decisions:** planning decision 69; design decision T107 (the stored column and its save rule); CLAUDE.md scope-freeze exception; `pnpm db:types` and `pnpm db:map` regenerate the types and database map; screens and emails page after.

## Plan

**Architecture:** a `favorite boolean not null default false` column on `lists.list_items`, carried by `save_list_checked` and `get_shared_list` exactly the way the gift note is (`20261130230000_list_item_note.sql`). One pure function sorts gifts for a friend's view. My list keeps the list's own order and only gains the star and tint. The limit is the `list_max_favorites` setting, read by the My list page for a signed-in owner and passed down; guests get no star.

**Tech stack:** Postgres migration, Next.js 16 server page + client components, Vitest (unit, component, local-db), Playwright.

**Branch:** `JimtheBurger/all-190-favorites` from `main`. Run everything from a worktree.

## Global constraints

- Copy: star button `aria-label` is "Mark {name} as a favorite" / "Remove {name} from favorites" with `aria-pressed`; a friend's star has `aria-label="Favorite"` (role img); limit note is "You can star up to {n}."; sort control label "Sort", options "Default", "Price: low to high", "Price: high to low".
- Sorting never writes `position` and never reorders the saver's gift list (spec > How the list is ordered).
- The owner never sees claims and the owner's order never depends on them (decision 39).
- No new free-text `console.log` (E6). Comments say why, no ALL-# (T86).

## Review focus

1. **Older tab or rolled-back deploy saves without `favorite`** → stars kept. Test in Task 1.
2. **Owner opens own share link while gifts are claimed** → same order as with no claims. Test in Task 4.
3. **A gift just bought through Buy** (in `ordered`, no claim yet) → sits in the claimed group. Test in Task 4.
4. **More than the limit already saved** (two tabs) → all shown starred, further stars disabled, saving still works. Test in Task 3.
5. **A direct call to `save_list_checked` with `"favorite": null` or a non-boolean** → the save still works and keeps the gift's favorite. Test in Task 1.

---

### Task 1: The column, the setting and the two functions (AC-2, AC-5)

**Files:**
- Create: `supabase/migrations/20261203100000_list_item_favorite.sql`
- Modify: `apps/web/modules/lists/lib/lists.ts` (`Gift`, `ListItemRow`, `LIST_ITEM_COLUMNS`, `rowToGift`, the shared-list mapping), `apps/web/modules/lists/lib/save-list.ts` (`toRow`), every test fixture that builds a `Gift` (gift-app, shared-list, list-buy, claim-offer and others: `pnpm typecheck` lists them), `supabase/tests/app_settings.test.sql` (its `set_eq` list of keys), `design/decisions.md` (T107), generated types (`pnpm db:types`), `design/database-map.html` (`pnpm db:map`)
- Test: `apps/web/modules/lists/__tests__/save-list.test.ts`, `supabase/tests/list_item_favorite.test.sql`

**Interfaces:**
- Produces: `Gift.favorite: boolean`; `ListItemRow.favorite: boolean`; `ListRow.favorite: boolean` (always sent); `get_shared_list` items carry `favorite`; setting `list_max_favorites` = `'3'`.

- [ ] **Step 1: Write the failing tests.** In `save-list.test.ts`: `"saves a gift's favorite, reads it back, and un-stars it"` (save `{...gift("Socks"), favorite: true}` → `first.items[0].favorite === true` and `getMyList()` agrees; save again with `favorite: false` → `false`). In pgTAP: calling `lists.save_list_checked` with an item JSON that has **no** `favorite` key leaves a starred row starred; `lists.get_shared_list(token)` items include `"favorite": true` for it, for anon and for the owner; `select value from concierge.app_settings where key = 'list_max_favorites'` is `'3'`; an item with `"favorite": null` and one with `"favorite": "yes"` both save and keep the row's favorite.
- [ ] **Step 2: Run** with local Supabase started (the local-db tests are skipped without it) `pnpm test:db` and `pnpm db:test`. Expected: FAIL (no column), not skipped.
- [ ] **Step 3: Write the migration.** Expand only. Add the column with a comment; insert the `list_max_favorites` row with a description ("Most gifts a list owner can star as favorites. My list enforces it; the database doesn't, because favorites are display only (planning decision 69).") in the same style as `list_max_items`; `create or replace` both functions from their `20261130230000_list_item_note.sql` bodies, adding `favorite` the same way as `note`: on update, `favorite = case when jsonb_typeof(item.value -> 'favorite') = 'boolean' then (item.value ->> 'favorite')::boolean else li.favorite end` (a missing key, null or a non-boolean keeps it; never a cast error that loses the whole save); on insert, `coalesce(..., false)`; returned in the save's `items` and in `get_shared_list`'s items. `add_item` is untouched (new gifts default to false). Then `toRow` always sends `favorite: input.favorite === true`.
- [ ] **Step 4: Run** `pnpm db:types`, `pnpm db:map`, `pnpm test:db`, `pnpm db:test`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(db): a gift can be a favorite, saved with the list (ALL-190)`.

### Task 2: Sort for a friend's view (AC-6, AC-7, AC-8) [P after Task 1]

**Files:**
- Create: `apps/web/modules/lists/lib/sort.ts` (not "order": here that word means a purchase)
- Test: `apps/web/modules/lists/lib/__tests__/sort.test.ts`

**Interfaces:**
- Produces: `export type ListSort = "default" | "price-asc" | "price-desc";` `export const LIST_SORTS: { value: ListSort; label: string }[]` (labels from Global constraints); `export function sortForViewer<G extends Gift>(gifts: G[], sort: ListSort, isClaimed: (gift: G) => boolean): G[]` — returns a new array; input order is the list's own order.

- [ ] **Step 1: Write the failing tests** with gifts A($20) B($5,★) C($20) D($50,★,claimed) E($1,claimed):
  - default → `[B, A, C, D, E]`
  - price-asc → `[B, A, C, E, D]` (A before C: tie keeps list order)
  - price-desc → `[A, C, B, D, E]`
  - `isClaimed = () => false` with default → `[B, D, A, C, E]` (one group, the owner's case)
  - no favorites, default, nothing claimed → same order as input; input array not mutated
- [ ] **Step 2: Run** `pnpm --filter @gifts-af/web exec vitest run modules/lists/lib/__tests__/sort.test.ts`. Expected: FAIL (module missing).
- [ ] **Step 3: Implement** with a stable sort on a copy (`toSorted`), key = (claimed ? 1 : 0, then per sort: favorite first / price asc / price desc, then original index).
- [ ] **Step 4: Run** the same. Expected: PASS.
- [ ] **Step 5: Commit** `feat(lists): sort a shared list by favorites or price, claimed last (ALL-190)`.

### Task 3: Star and tint on the card, and starring on My list (AC-1–AC-4, AC-12)

**Files:**
- Modify: `apps/web/modules/lists/components/gift-card.tsx`, `.../gift-list.tsx`, `.../gift-app.tsx`, `apps/web/app/lists/page.tsx`, `apps/web/app/globals.css` (a `--favorite` background token, light and dark), the Tailwind theme mapping for it, `design/ui.md` (a row for the token)
- Test: `apps/web/modules/lists/components/__tests__/gift-card.test.tsx`, `.../gift-app.test.tsx`, `apps/web/test/tokens.test.ts` (`["card-foreground", "favorite"]` and `["muted-foreground", "favorite"]` pass contrast in both themes)

**Interfaces:**
- Consumes: `Gift.favorite`.
- Produces: `GiftCardProps.onFavorite?: (gift: G) => void` and `GiftCardProps.favoriteDisabled?: boolean`; same two pass through `GiftListProps`. `GiftAppProps.maxFavorites?: number | null` (null or absent: no star, the guest case).

- [ ] **Step 1: Write the failing tests.** Card: with `onFavorite`, a toggle button with the Global-constraint labels and `aria-pressed`, in the top-left; clicking calls `onFavorite(gift)`; `favoriteDisabled` disables it unless the gift is already a favorite (you can always un-star). Without `onFavorite`, a favorite shows a `role="img"` star named "Favorite" and no button; a non-favorite shows nothing. A favorite's `<article>` has the tint class (`data-favorite="true"` to assert on). GiftApp, with `maxFavorites: 3`: starring a gift doesn't change the rendered order; after 3 stars, the other stars are disabled and "You can star up to 3." shows; un-starring re-enables; an `initial` with 4 favorites renders all 4 starred, the rest disabled, and a later add still saves; with `initial={null}` (guest) no star renders.
- [ ] **Step 2: Run** `pnpm --filter @gifts-af/web exec vitest run modules/lists/components/__tests__/gift-card.test.tsx modules/lists/components/__tests__/gift-app.test.tsx test/tokens.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement.** Star icon from `lucide-react` (`Star`, filled with `fill-current` when on), in a `size-11` round button at `left-1 top-1` styled like the ×, with `z-10` so it sits above the Edit button's whole-card cover. Tint: a favorite card uses `bg-favorite` **instead of** `bg-card` (not stacked), a faint yellow token whose contrast `tokens.test.ts` checks. GiftApp toggles with `saver.edit({ ...gift, favorite: !gift.favorite })`; count = `gifts.filter(g => g.favorite).length`; `favoriteDisabled = count >= maxFavorites`. `app/lists/page.tsx` reads `appSettingInt("list_max_favorites")` only on the signed-in path, alongside its other settings, and passes it; the guest path passes nothing.
- [ ] **Step 4: Run** the same. Expected: PASS.
- [ ] **Step 5: Commit** `feat(lists): star up to 3 favorites on My list (ALL-190)`.

### Task 4: Sort control and ordering on the shared list (AC-6–AC-11)

**Files:**
- Modify: `apps/web/modules/lists/components/shared-list.tsx`
- Test: `apps/web/modules/lists/components/__tests__/shared-list.test.tsx`

**Interfaces:**
- Consumes: `sortForViewer`, `LIST_SORTS`, `ListSort` (Task 2); `GiftList` read-only star (Task 3).

- [ ] **Step 1: Write the failing tests.** Favorites first on Default, signed in and out (AC-6); picking each price option reorders (AC-7); a claimed gift and a gift in `ordered` both sit below unclaimed ones (AC-8); with `isOwner: true` and claims in the data, the order equals the no-claims order (AC-10); a signed-in claim moves the gift to the claimed group, and un-claiming moves it back and announces "{name} is back with the unclaimed gifts" (AC-9); the sort starts at Default on mount (AC-11).
- [ ] **Step 2: Run** `pnpm --filter @gifts-af/web exec vitest run modules/lists/components/__tests__/shared-list.test.tsx`. Expected: FAIL.
- [ ] **Step 3: Implement.** `useState<ListSort>("default")`, a labelled native `<select>` above the list. `isClaimed = list.isOwner ? () => false : (g) => g.claim !== null || ordered.includes(g.id)`. No freeze while a dialog is open: the backdrop covers the list. Un-claim sets the existing `announcement` text.
- [ ] **Step 4: Run** the same. Expected: PASS.
- [ ] **Step 5: Commit** `feat(lists): friends sort a list by favorites or price, claimed gifts last (ALL-190)`.

### Task 5: Browser journey, docs and the local demo (AC-12 and the whole flow)

**Files:**
- Create: `apps/web/e2e/favorites.spec.ts`
- Modify: `design/technical-design.md` (lists section: favorites, ordering), `design/operations.md` (the E9 saved query: lists with at least one favorite)

- [ ] **Step 1: Write the journey.** Owner (`signIn(page)`) adds 4 gifts, stars 2, sees order unchanged and tint; a second, signed-out context opens the share link: favorites first; Price low→high reorders; claims one (as a guest with a name) → it drops below the unclaimed. A `@layout` test checks the star, × and sort control fit at 320 px with `e2e/phone-layout.ts`.
- [ ] **Step 2: Run** `pnpm e2e -- favorites`. Expected: PASS (it passes once Tasks 1–4 are in; it's the real-thing test behind the component fakes, E5).
- [ ] **Step 3: Full check:** `pnpm lint && pnpm typecheck && pnpm test && pnpm build`, plus `pnpm db:map:check` and `pnpm db:types:check`. Expected: all pass.
- [ ] **Step 4: Show Jim on localhost** (`pnpm dev` with local Supabase): My list with stars and tint, the shared list as a friend with sort and a claimed gift, phone and desktop, light and dark. Screenshots saved for the ticket. **No PR until Jim says go.**
- [ ] **Step 5: Commit** `test(lists): a favorites and sorting journey (ALL-190)`.

After Jim's go: PR (`feat: favorite up to 3 gifts and sort a shared list by price (ALL-190)`, `Part of ALL-190` until the live check), adversarial review, `pnpm gallery` and republish the screens page, evidence on the ticket.

## Before coding: consistency check

- [x] Every acceptance criterion maps to a task and a test (AC-1–4, 12: Task 3; AC-5: Task 1; AC-6–11: Tasks 2 and 4; whole flow: Task 5).
- [x] Every task traces back to a story or criterion.
- [x] No open questions are left.
- [x] Adversarial review of the plan done (2026-11-30); both blockers and all should-fixes folded in.
