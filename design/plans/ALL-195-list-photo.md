# ALL-195: reuse a list gift's photo instead of a paid lookup

**Spec:** Linear ALL-195 (owner, 2026-11-29, a scope-freeze exception). Its acceptance criteria are the spec. Decision T106, revising T83's "never a list item's own picture".

## The rule

- A kept list gift whose photo the lists product stored in **our own bucket** (`list-photos/<gift id>.jpg` on our Supabase storage's origin; `ownStoredPhoto` in `ideas/store.ts`) uses that photo as the idea's `image_url`, and no Zinc photo lookup is made for it.
- Any other list photo isn't reused (plan review): a guessed Amazon link (`images-na.ssl-images-amazon.com/images/P/<ASIN>`, often a 1×1 blank) would replace a real Zinc photo, and a server the list owner picked could see when the buyer opens the round. Those, a missing photo and local dev's `http://` storage all get Zinc's photo as before.
- The list's photo wins over Zinc's in every route, so the idea shows the picture the list owner chose (AC-1). A check-only gift, which had no photo before, now shows the list's.
- AI ideas are unchanged: never a list photo, never an AI-written URL.

## Why T83 can be revised

T83 kept idea photos to Zinc's. A photo stored in our own bucket was put there by the lists product from the list owner's gift, and the buyer already sees it on the shared list. Reusing it reveals nothing new and reaches no outside server (T42). It's `https://` in production, and `gift_ideas.image_url` accepts only `https://`. **Accepted risk:** a bucket photo is deleted with its gift. If the list owner later removes the gift, the photo goes blank on the idea, order, saved gift and reaction screens, which fall back to the gift icon. Keeping a copy is parked in `planning/ideas.md`.

**Live check (AC-4):** for one real round with list gifts, compare its `lookup_ideas` cost (one cent per call made) with the number of `ideas.list_gift` lookups plus photo calls, and with the Zinc dashboard's Data API calls for that run's minute. A kept gift with a bucket photo should add no details call. This isn't forced on production; it stays Still open until a real round runs.

## Tasks (test first; each test seen failing)

1. `ideas/store.ts`: `ListGift.imageUrl`, read from `lists.person_list`'s `image_url` and kept only when `ownStoredPhoto` says it's this gift's own file in our bucket (lists' `storedPhotoId` owns the naming, T19); the https check is in `run.ts`. Fixtures in `idea-run.test.ts`.
2. `ideas/run.ts` `quoteOne`: `imageUrl: g.imageUrl ?? (Zinc's details photo)`, and `photo: null` when `g.imageUrl` is set.
3. Tests in `idea-run.test.ts`:
   - AC-1: an offers-route gift with an https list photo: one Zinc call (offers), the idea's photo is the list's, cost 1¢.
   - AC-2: the same gift without a photo: offers plus details, Zinc's photo, as before. An `http://` photo counts as none.
   - AC-3: three gifts, one with a list photo: 3 offers and 2 details calls, 5¢ recorded.
   - A details-route gift with a list photo shows the list's photo; a check-only gift with one now has it.
4. The e2e list journey: the check-only camp mug gets a photo on another server, and its idea doesn't reuse it (`e2e/rounds.ts` `listFor` takes an optional photo). A guard only: local storage is `http://`, so reuse itself is proven by the unit and local-DB tests.
5. Docs: T106 in `design/decisions.md`, `design/technical-design.md` §6.3 step 5a, and T83's row pointing to T106.

## Principles check

- **Simplest version?** One field read and one condition; no setting, because there's nothing to tune. The off switch is a code rollback (E7): it only changes where a photo comes from, and no money is at stake beyond 1¢ lookups.
- **Hard-coded values?** None.
- **Product boundaries?** The photo arrives through `lists.person_list`, the lists product's interface (T19).
- **New personal data?** None: the buyer already sees the photo on the shared list (T42). Events stay ids only (E6).
- **Seeing it on production (E9):** fewer Data API calls on the Zinc dashboard per round with list gifts, and list ideas whose `image_url` matches their list item's.
