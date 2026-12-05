# ALL-177 A phone number Zinc refuses is accepted in Settings: Spec and Plan

**Goal:** a phone number that can't be a real US number is refused when it's saved, and if Zinc still refuses a buyer's phone, the buyer is told to check it in Settings instead of "The store couldn't take the order".

**Links:** [ALL-177](https://linear.app/allens-forever/issue/ALL-177) · found by ALL-29's sandbox order (comment 2026-11-25) · T56 (the buyer's phone, `concierge.accounts.buyer_phone`) · planning 71 (3) (customers always informed) · `design/operations.md` > Card failure codes · Zinc docs: [Create Order](https://www.zinc.com/docs/v2/api-reference/orders/create-order.md), [Error handling](https://www.zinc.com/docs/v2/api-reference/introduction/error-handling.md).

## What Zinc actually does (sandbox, 2026-12-05)

POST /orders with only `phone_number` changed:

| Took it (201) | Refused it (422) |
|---|---|
| 2125551234, 2125550100, 2125550199, 2065550100, 6505550100, 2129111234, 8005551234, 9005551234 | 5555550100, 5555551234, 5555550200, 2115551234, 9115551234, 9995551234, 3715551234, 3705551234, 2121234567, 0125551234, 123 |

So Zinc checks the area code against the ones in use (555, N11, 999, 370, 371 are refused) and the exchange's first digit. The ticket's 5555550100 failed for its **area code 555**, not for 555-01xx, which Zinc takes. The refusal body is `{"error": {"code": "validation_error", "message": "shipping_address: Invalid phone number: '…'. …", "details": {"errors": [{"field": "shipping_address", …}]}}, "detail": [...]}`: the field is the whole address; only the message names the phone.

## Spec: what it does

### Who it's for and what they can do

1. **A real number or nothing:** as a buyer, when I type a phone that can't be a US number, I'm told "Enter a valid 10-digit US phone number." and nothing is saved, wherever I type it (Settings, the confirm page, the Buy sheet).
2. **Told what to fix:** as a buyer whose order Zinc refused because of my phone, I'm told "Check your phone number in Settings", with a link, on the screen after Buy, on the gift's line, on its fix page, in the email, and in my payments list.

### Acceptance criteria

| # | Given | When | Then |
|---|---|---|---|
| AC-1 | A phone whose area code or exchange starts with 0 or 1, whose area code is 555 or N11, or that's a fictional 555-01xx (5555550100, 5555551234, 9115551234, 2121234567, 2125550100) | `normalizePhone` reads it | It returns null. A real-shaped number ((212) 555-1234, +1 212 555 1234, 8005551234) still returns its 10 digits |
| AC-2 | A buyer | They save 5555550100 in Settings > Paying for gifts | Refused with "Enter a valid 10-digit US phone number."; `buyer_phone` unchanged. The confirm page and Buy sheet phone steps go through the same `saveCardPhone` and refuse it the same way (`bad_phone`) |
| AC-3 | Zinc answers POST /orders with its 422 `validation_error` whose message says "Invalid phone number" | The order is placed (approve, try again, list buy, held placement: all `placeRound`) | The order fails as today (`failure_type` `failed`, nothing bought, card kept) and `failure_code` is `invalid_phone_number`. `order.phone_rejected` (ids only, `alert: true`) is logged; the message and number are never kept or logged |
| AC-4 | A 422 `validation_error` about anything else, or a phone message under another code | The order is placed | Unchanged: `failed`, no `failure_code`, no event |
| AC-5 | An order failed with `failure_code` `invalid_phone_number` | The buyer sees the result after Buy (confirm page, fix page's Buy, Buy sheet) | "Check your phone number in Settings", that nothing was bought, and a "Fix your phone in Settings" link to `/settings/paying` |
| AC-6 | Same order (card) | The round screen line, the fix page and Settings > payments show it | "Check your phone number in Settings · nothing was charged" on the line; the fix page says the same with the Settings link; the payments list says "Phone number refused" |
| AC-7 | Same order, round open | The tick tells the failure | The email says the store couldn't use their phone number, nothing was charged, and to check it in Settings and buy it again (one gift or the summary). Its button opens the fix page, which has the Settings link and Try this gift again. The closing email says to check it before the next gift |

### Out of scope

- **Holding the gift and sending it again by itself once the phone is fixed** (like an address hold). That needs a new hold reason in `fail_order_row` / `record_outcomes`: a migration and a bigger change. Today the buyer fixes the phone and uses the fix page's "Try this gift again" (one store retry per gift). Reported back to the owner.
- **Phones already saved** that fail the new check: not changed. Production has 1 saved phone and 0 fail the check (2026-12-05).
- **Area codes not in use** (999, 370, 371): a shape can't tell them; a full list means a library (libphonenumber) and keeping it current. A real buyer types their real number, so this is left to AC-3's message. Owner question in the report.
- An asynchronous phone failure (webhook): Zinc refuses the phone on create, before any order exists.

### What was decided, and why

| Question | Answer | Why |
|---|---|---|
| What counts as valid? | 10 digits after dropping a leading 1; area code and exchange start 2-9; area code not 555 or N11; not 555-01xx | The owner's brief: NANP shape and no 555-01xx (Zinc takes 555-01xx, but a fictional number can't take a delivery call). Claude added the two area-code rules the sandbox showed. No library (E1, principle 1) |
| Where is "it was the phone" kept? | `orders.failure_code` = `invalid_phone_number`, written by `placeRound` right after `record_outcomes`, only on those failed orders with no code yet; a failed write is logged (`order.phone_code_unsaved`, alert), never thrown | The column and its display tables (`CARD_CODE_TITLE`, `NOT_BOUGHT_CODE`) exist for this. It's a label on an already-ended order, not a money write. Teaching `record_outcomes` to take a code is a migration PR first (E7) for no gain in safety. Every email is sent after `placeRound` returns, under the round's lease. **[Claude's call]**; the reviewer preferred the migration |
| How is a phone refusal recognised? | The Zinc client reads the 422's message for "Invalid phone number" and sets `ZincError.phoneRefused`; the message is then dropped | The field is `shipping_address`, so there's no field or code to go on. The client is the vendor boundary (E4); the message echoes the number, so it's never stored or logged (E6) |
| Owner alert? | `order.phone_rejected`, `alert: true`, runbook row in operations.md > Card failure codes | After this fix it means our check let a bad number through (an unused area code), which the owner should see (E8) |

## Principles check

- **Simplest version?** Cut: the hold-and-resend, a phone library, a migration.
- **Hard-coded values?** None: the number shape is a true constant.
- **Product boundaries?** All in `modules/concierge` and `app/`.
- **New personal data?** None. The phone is never logged; the code is ours.
- **Docs and decisions:** operations.md > Card failure codes gets a row for `invalid_phone_number`.

## Plan (as built)

1. **Validator (AC-1, AC-2):** `normalize-phone.test.ts`; `card-db.test.ts` saves 5555550100 (refused); e2e `paying-for-gifts.spec.ts` types it and is refused. Copy "Enter a valid 10-digit US phone number." everywhere `bad_phone` is worded. Example and test numbers that went through the check changed to (212) 555-1234. Fixtures written straight to the database keep 5555550100: they never pass the check, and Zinc is faked.
2. **Recognising the refusal (AC-3, AC-4):** `client.ts` `phoneRefused`; tests in `zinc-adapter.test.ts` with Zinc's real body.
3. **Saving it (AC-3):** `place.ts` `markPhoneRefused`; real-database tests in `card-placing-db.test.ts`.
4. **Words (AC-5–AC-7):** `outcomeOfGift` reports reason `invalid_phone_number`; `outcome.tsx`, `gift-status.ts`, fix page, Buy sheet, `payment-line.ts`, `money-path.ts`. Tests in `outcome.test.tsx`, `fix-screen-card.test.tsx`, `round-screen.test.tsx`, `sheet.test.tsx`, `payment-line.test.ts`, `card-money-path.test.ts`.

## Adversarial review (T55)

PR review (fresh agent, #292): no blockers. Taken: one `order.phone_rejected` per run (with `order_count`), not one per gift; the Buy sheet keeps "See the gift" beside the Settings link; the message match is anchored on Zinc's format; T117 records that `failure_code` can hold our own code; a comment says why the other gifts are still sent after a phone refusal (left unsent, they'd be held to retry with the same phone).


Spec review (fresh agent, 2026-12-05): its blocker was that the rule and matcher were guesses; the sandbox probe above replaced both. Should-fix taken: the TS write logs instead of throwing and filters on round, status and an empty code. Not taken: the migration (above). Its "one retry gets used up" point stays with the hold-and-resend owner question. Its wallet point: every account pays by card now (T61 lifted), and the email words don't depend on the way of paying.
