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
- **Gifts that move under your finger:** starring doesn't move anything on My list. On a friend's view, a claimed gift moves to the claimed group only once the claim dialog has closed.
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
| AC-9 | A friend claims, buys or un-claims a gift on the page | The claim changes and the dialog closes | The gift moves to its new group without a reload |
| AC-10 | The owner has favorites | A friend claims one of the owner's gifts | The owner's order, on My list (the list's own order) and on their own share link (favorites first), is the same before and after the claim (decision 39) |
| AC-11 | A friend has picked a sort | They reload or come back | The sort is back to Default |
| AC-12 | Any of the above | At 320 px and on desktop, light and dark | The star, × and sort control fit and work; the tint is visible and text passes contrast |

### Out of scope

- The concierge using favorites (display only, Jim 2026-11-30).
- Starring from the browser extension or the add-from-link flow. New gifts start unstarred.
- Copying favorites when a friend adds a gift to their own list ("Add to mine").
- Remembering a friend's sort choice.
- Dragging to reorder.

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
| A $0 gift under price sort | Sorts as $0 (cheapest) | [Claude's call]: prices are never null |

## Principles check

- **Simplest version?** One column, carried by the existing save and share-read functions. One pure sort function used by both views. No saved sort preference, no new endpoint.
- **Hard-coded values?** `list_max_favorites` in `app_settings` (T23). The "up to 3" note reads it.
- **Product boundaries?** Lists module only.
- **New personal data?** None. A yes/no on a gift.
- **Off switch (E7, E9):** display only and no money moves; rollback is a Vercel instant rollback, and a missing `favorite` key keeps what's saved, so an older deploy doesn't wipe stars. The new column is additive (expand only).
- **How we'll see it working on production (E9):** a saved query counting lists with at least one favorite, plus the live check of starring and sorting on giftsaf.com.
- **Docs and decisions:** planning decision for favorites and sort; CLAUDE.md scope-freeze exception; `pnpm db:types` and `pnpm db:map` regenerate the types and database map; screens and emails page after.

## Plan

Written after the spec review.
