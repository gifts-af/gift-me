# Longer-term product ideas

Ideas for after the MVP. **Nothing here is in MVP scope.** The PRD's roadmap ("Public launch" and "Later") stays the source of truth for what's planned, and an idea only moves there by a decision in `decisions.md`.

Each idea notes where it came from and how it relates to what's already decided.

## The bigger picture

These ideas sit inside a wider platform plan: scan-to-gift brings people in, gift lists keep them, and Gift Concierge earns. The platform, roadmap and go-to-market plan are in [`strategy.md`](strategy.md) (decisions D31–D35).

Source: owner and Jim, Discord, 2026-10-24, and follow-ups on 2026-10-25.

## Ideas

### 1. Real cards with a QR code inside
A physical greeting card with a QR code that takes the recipient straight to a gift card, or even to pick a specific gift.
- **Why:** gift cards mailed in envelopes get stolen. A QR code tied to a secure, signed-in claim means a stolen card is worthless to the thief.
- **Related:** D24 already lists a digital gift card as a later fallback for missed deadlines. Research covers digital gift card APIs (Tango Card, Giftbit in `research/purchasing-feasibility.md`) and recipient-chosen gifts (Goody-style links). Printing and mailing cards would need a card-printing service **[Verify]**.
- **Source:** the owner's mom.

### 2. "Buy me a drink" QR code on clothing and party gear (primary use case)
A QR code on something the person wears. Anyone can scan it and buy the wearer a drink.
- **Main audience: college students.** Cool shirts and clothing that students buy for the chance of a stranger buying them a drink, and an easy way to connect without walking up to someone first.
- **Also party gear:** sashes, tiaras and the like for bachelorette and bachelor parties. Who doesn't want to buy the bride or groom a drink?
- **Anonymous by design:** everything goes through our platform with payment links, so neither side sees the other's personal details. The sender can choose to be found, either through a profile or by taking a selfie when they send, so the wearer can spot them.
- **Why it matters:** this is a **user acquisition engine**. If scanning and paying is close to friction-free, every scan brings in a new user. Give gear away to friends, people scan and join, then start buying the gear for others. Free marketing that keeps spreading, and a playful front door to the rest of the platform.
- **Variations:** a bartender puts a QR code above the bar so people can order drinks for someone without flagging him down (Jim).
- **To work out when brainstormed:**
  - How the drink is redeemed: a cash payout to the wearer, or bar partners who honor the code
  - Moving money between strangers: a payments provider that handles payouts would carry most of the payment rules **[Verify]**
  - Safety: the wearer controls whether to meet the sender, and can block or report
  - The scan-to-pay flow: as few steps as possible, ideally no sign-up before paying
  - Drinking age: the gift is **any drink**, not just alcohol (owner). Different versions (for example coffee, or 21+ only) can be planned later.
- **Source:** owner, with additions from Jim. The owner thinks it's very doable and wants to brainstorm it further.

### 3. Thank-you card reminders
For people using a gift list: once a gift arrives, remind them to send a thank-you, maybe with a ready-to-send card.
- **Related:** reuses the round engine's reminders and the reaction prompt (D-2). Small once gift lists exist.
- **Source:** owner.

### 4. Pay-it-forward cookie
A gift cookie with a barcode. The recipient scans it and pays a cookie forward to someone else.
- **Why:** a chain of small gifts that spreads the platform.
- **Related:** same "scan to gift" mechanics as ideas 1 and 2.
- **Source:** owner.

### 5. Pay-it-forward collectible plushie
A cheap, lovable, collectible plushie sent with a code. The recipient scans and pays a plushie forward to someone else.
- **Why:** taps the Jellycat-style collecting craze. College students love them, and young parents (moms especially) would send them to each other and their kids. Collecting gives a reason to come back: new characters, seasons, limited runs.
- **Related:** the same pay-it-forward mechanic as the cookie (idea 4), with a bigger, longer-lasting gift.
- **To work out:** our own characters (not lookalikes of an existing brand), unit cost and shipping cheap enough to send, a manufacturer, and safety rules for toys given to children **[Verify]**.
- **Source:** owner.

### 6. Invite a non-user through an action
A GiftsAF user does something that emails a friend who has no account. For example, Jim asks his friend Edgar for his address or what he'd like. Edgar answers from the email, then lands on a short "get your own GiftsAF going" teaser.
- **Why:** it's how GiftsAF spreads. Every gift a user sends can bring in someone new.
- **Related:** builds on ALL-23's signed action links, which today only work for an account's owner. Ticket: ALL-49.
- **To work out:** which actions can go to a non-user, whether they sign up as part of the tap, and what the sender learns.
- **Source:** owner, 2026-11-01, while specifying ALL-23.

### 7. Concierge for your own list (premium)
The concierge works for you as a receiver, not only as a giver. It curates suggestions for **your own** gift list from what it learns about you, and you add the ones you like so others can buy them for you.
- **Why:** a good list is the best source of gifts (D37), but keeping one up to date is work. This keeps your list fresh without you having to think of things. It's the "automated receiving" half of premium in strategy §6.
- **Related:** the same idea engine as ALL-27, pointed at yourself instead of someone you buy for. You stay in control: suggestions only reach your list when you add them. Pricing: ALL-76.
- **Keep AI costs contained (owner, 2026-11-03):** every run costs AI and product-lookup spend. Options: run it **only on demand** ("Suggest ideas for my list"), or gate it with limits such as a number of runs per month, a minimum time between runs, or a few scheduled runs before your birthday and the holidays. Limits are settings, not code (T23), so they can differ by plan. Or charge for it: let people schedule runs freely and charge **per run**, covering our cost plus a margin (pricing: ALL-76).
- **To work out:** what it learns from (your captures, what you've added, gifts you kept or returned), which of the cost options above, and whether suggestions can be timed to your birthday or the holidays.
- **Source:** owner, 2026-11-03.

### 8. Secret Santa groups
A family, friend group or office runs a Secret Santa on GiftsAF. The organiser invites people and sets a budget and date, and GiftsAF draws names. Each person sees only who they're buying for, sees that person's list (or AI ideas if they have none), and buys and ships in one tap.
- **Why:** one organiser brings a whole group onto the platform, and it uses what we already have: lists, gift ideas, budgets, addresses and one-tap buying.
- **To work out:** who can't draw whom (couples, last year's match), keeping the draw secret even from the organiser, shipping without showing the buyer the address, anonymous questions ("what size?"), and people who aren't users yet.
- **Ticket:** ALL-82. **Source:** owner, 2026-11-02.

### 9. White Elephant gift help
Someone is going to a White Elephant (or Yankee Swap) party. There's no recipient, just a strict price limit, a date and maybe a theme or crowd ("office", "funny"). GiftsAF suggests gifts people will fight over, in budget and arriving before the party, and buys them in one tap.
- **Why it's different:** the idea engine (ALL-27) works from the occasion and crowd instead of a person's facts, the price limit is a rule of the game, and the gift ships to the buyer.
- **Maybe later:** organiser tools (invite guests, share the limit and date, reminders).
- **Ticket:** ALL-83. **Source:** owner, 2026-11-02.

### 10. Affiliate links as income
Earn a commission when people buy through GiftsAF, through Amazon Associates and other retailer programs: on list items bought by clicking through to the store, on gift ideas, and on products added from the extension.
- **Rules we already have:** gifts are never ranked or picked by commission (PRD G-5), and partners get no names or emails (T42).
- **To work out:** whether it works with Zinc-placed orders or only click-throughs, each program's terms (disclosures, bans on links in email or extensions), and whether rewriting links people paste onto their own list is allowed and honest.
- **Related:** competitors mostly earn this way (strategy §1). Pricing: ALL-76. **Ticket:** ALL-84. **Source:** owner, 2026-11-02.

### 11. A GiftsAF MCP server for AI assistants
Let people's AI assistants (Claude, ChatGPT, Muse and the like) use GiftsAF for them through MCP, the standard way assistants call outside tools: "add Mom's birthday", "what should I get Dad?", "add this to my list", "buy the first idea".
- **Why:** meets people where they already ask for help. The PRD names big AI shopping assistants as the main threat; this makes them a channel instead. They bring the request, we bring the people, dates, lists, ideas and buying.
- **Rules to keep:** the assistant signs in as the user with scopes they choose, buying stays within the user's approval or limits, it returns only the data a request needs (T42), the spoiler rule (D39) holds, and every action shows in the app and can be revoked.
- **To work out:** which assistants support remote MCP servers and how they sign users in, pricing (premium or per action, ALL-76), and limits on AI cost.
- **Source:** owner, 2026-11-03.

### 12. Wish for a kind of gift, not a specific product
A person's own list can hold general wishes next to specific products: a brand ("Darn Tough socks"), or a thing they need ("a trunk organizer"). When they share the list, buyers see both kinds, and for a general wish they pick the actual product.
- **Why:** people often know the kind of thing they want, or the brand, but not the exact item. A general wish points buyers in the right direction and leaves them the choice.
- **Scope (owner, 2026-11-21):** after launch, and for the person's own shared list only. It isn't something gift rounds buy against.
- **Related:** lists are product-shaped today (name, price, link, photo), so a general wish needs only a description and perhaps a price range, with no link. Claims (39) still apply: the owner never sees what was bought. Later, the idea engine (ALL-27) could suggest products for a buyer from a general wish.
- **To work out:** how a general wish looks on the shared list next to products, and whether more than one buyer can claim it (socks can be given twice; a trunk organizer can't).
- **Source:** owner, 2026-11-21.

### 13. Snap a photo of something to add it
See something you like in a shop or at a friend's? Take a photo, then tap Share › GiftsAF. Choose **My list**, to add it as a wish, or one of **your people**, to save it as an idea for them.
- **When (owner, 2026-11-21):** after launch.
- **Why:** many gift ideas start out in the real world, not on a web page. Taking a photo and sharing it is the fastest way to catch one before it's forgotten.
- **How it could work:** AI reads the photo to name the product and its brand. A Zinc search then finds a product someone could buy. The result is checked, then added to the list or the person as a suggestion. When the exact product can't be found, it becomes a general wish (idea 12).
- **The Share menu:** the installed web app can appear in Android's Share menu (the Web Share Target in `app/manifest.ts`). iPhone doesn't let web apps appear there, so iPhone needs a native app with a share extension, or an in-app "Add from photo" button that opens the camera.
- **Related:** photos saved for a person go through capture reading (25, 47). Something only seen in a photo is recorded as "already has", so a photo meant as a gift idea has to say so. Emailed notes with images already exist. Reading a photo with AI costs money, so it follows 53 (test and admin users only) unless that's decided otherwise.
- **To work out:** iPhone (a native app, or a camera button only), what happens when the product can't be identified, and the cost per photo.
- **Source:** owner, 2026-11-21.

### 14. Photo of a whole list
Take a picture of a list, such as a kid's letter to Santa, a handwritten note, or a screenshot of someone's Notes app. GiftsAF reads every line and turns it into gifts. Choose **My list** to make them your wishes, or one of **your people** to make it their list.
- **Why:** many wish lists already exist on paper or in a text. Typing them in is the step people skip. One photo turns the list Grandma got in the mail into something the family can claim from.
- **How it could work:** an AI reads the photo into lines ("LEGO fire station", "pink scooter", "slime kit"). You see the lines, tick the ones to keep and fix any misread words before anything is saved. Each line becomes a general wish (idea 12), or is matched to a product with a Zinc search when you ask (1¢ a lookup). For one of your people, the lines become a list you keep for them, which you can share with the rest of the family. That's useful for a child who has no account.
- **Related:** idea 13 (one item from a photo) shares the photo reading and the iPhone camera question. The person's list builds on lists for people who don't keep one themselves. Ideas from it go first in rounds (T82), like gifts on a linked list.
- **Privacy:** the photo is read and then thrown away; only the lines are kept (T42). A kid's letter can hold a name, an address or a school, so that text is never kept and never goes into a fact.
- **Cost:** one AI read per photo. Free for list owners, with a daily cap kept in settings (T23). Zinc lookups only on request.
- **To work out:** what a list for a person without an account looks like, and whether family members can claim from it. Also whether to keep lines in their order and with the child's own words, which is part of the charm.
- **Source:** owner, 2026-11-27, on list launch day.

## Parked during the scope freeze

One line each (CLAUDE.md > Scope freeze). Reviewed when the freeze lifts.

- Mother's Day and Father's Day reveals for a list owner, on the same rule as Valentine's (ALL-230 review, scope freeze rule 2).
- Let a list owner hide or delete gifts in their Claimed archive (ALL-230).
- An email opt-out for the after-the-occasion reveal email (ALL-230).
- Ask which occasion a claim is for, so a gift claimed early for a far-off birthday isn't revealed at Christmas (ALL-230).
- Thank-you notes from a list owner to the people who claimed their gifts (ALL-230).
- One buy pipeline (ALL-215 review, 2026-12-04): the Buy sheet (list and direct buy) has its own price check, caps and purchase functions, so every change to buying is done twice. Merging it into the round buy screen needs a prepare step without a lease and a looser `approve_round` (any open round, beside an existing order), so it waits until a change makes the duplication hurt.
- Settings > Payments reads every card order on each visit; page it (a setting for the page size) once buyers have long histories, and share one list of failure words with `gift-status.ts` (ALL-203 review).
- A per-person daily limit on expanding Amazon short links (ALL-199 review): today a signed-in script could make our server ask a.co many times, and Amazon could block Vercel's addresses.
- No cap on on-demand ideas for a person with no occasion (T120, owner 2026-12-05): their ideas have no arrive-by, so they never expire and keep adding up until bought, rejected or found again.
- A refused phone (ALL-177 review): hold the gift and send it again once the phone is changed, as an address hold does, and don't count a phone refusal against the gift's one store retry. Needs a migration; the same migration can say on `orders.failure_code`'s comment that it can hold our own codes (T117).
- Save Zinc's failure code for an order refused when it's sent (a 4xx on create, or the 409 lookup finding it already failed), not only for the webhook and sweep (ALL-197 review).
- Card buyers' tests: the held-round, moved-date race and gallery tests still use wallet buyers; run them for card buyers too (ALL-98 step 2 review).
- A Zinc connect that finishes just after an account moves to card leaves a key the card screen can't disconnect; have the switch also require no saved Zinc key (ALL-98 step 2 review).
- Let a buyer delete a capture's raw text and screenshot (D51, left by ALL-37).
- Sensitive-trait filter refuses ordinary words ("expecting", "can't afford", "lent") and misses curly apostrophes (ALL-37).
- Sensitive-trait word list misses HIV, epilepsy, asthma, PTSD, celiac and others (ALL-37).
- Facts aren't re-checked for sensitive traits before the AI prompt (ALL-37).
- Past orders keep a deleted list owner's name and address; nothing prunes them after delivery (ALL-37).
- An admin hard delete doesn't check for an order being placed (ALL-37).
- A catalog-wide test that every table has RLS and no definer function is public (ALL-37).
- Prompt-injection fixtures for captures (ALL-37).
- Zinc webhooks: refuse an empty secret, add a replay window (ALL-37).
- Uncaught errors may put database messages in server logs (ALL-37).
- Sizes panel: a wrong keyword hit ("Ring Light", "Top Gun", "Coat Hanger") narrows the panel to one size and can hide the one needed; consider showing all shared sizes when a match is uncertain (ALL-183).
- Switches that are off are pale grey on white and hard to see, which breaks ui.md rule 7 ("clickable looks clickable"); give the off track a visible edge in both themes (seen on the Sizes screen, 2026-11-26).
- Wider secret check on client bundles; constant-time cron secret compare (ALL-37).
- A claimer's name stays on a shared list after their account is deleted (ALL-37).
- Tell the buyer when a note or capture was read but nothing was learned from it (ALL-144's live check).
- On the fix page, "Yes, pick it" in the over-budget pop-up looks like it bought the gift; it only unlocks "Buy anyway" (ALL-29's real order).
- List gifts from stores we can't price, and Amazon ones with no product code, assume free shipping, so an order can be refused on price (ALL-29's real order).
- When two tabs edit the same gift, a refused save puts back this tab's whole copy, so starring in one tab can undo a rename made in the other (ALL-190's review; existing list-saver rule, hit more now that a star is one tap).
- Check all Google contacts by email for who's on GiftsAF: undecided (would revise T45); exact-email search is ALL-122, friends' lists and share back are ALL-180.
- "Buy it for them" on shared lists (owner, 2026-11-25; after launch, not MVP): we order, claim and ship the gift for a fee, while "I'll get it myself" and "I already got it" stay free. Needs card payments (ALL-98), an opt-in delivery address, and paying without concierge access; fee (lower than the concierge?), guest checkout and refunds undecided.
- The proxy treats a failed sign-in check as signed out (ALL-179).
- Give's layout shifts as it loads (ALL-179).
- A concierge request whose release fails shows as sent (ALL-179).
- Privacy and Feedback links inside the app (ALL-179).
- "No ideas" emails go one per round: one account got four at once on 2026-11-26; group them into one, like failures (ALL-116).
- **Size ask false hits (ALL-184 review):** "Ring Light" asks for a ring size; the card asks for personal data on a guess (principle 10). A narrower word list for asking than for showing, or a "this isn't clothing" link on the card.
- **Outlook files our emails as junk (2026-11-27):** an outlook.com sign-up's confirm email was delivered by Resend but never seen. Move DMARC past `p=none` once reports look clean, and consider Microsoft SNDS.
- **Terms of service page (owner, 2026-11-27; after launch):** Google's sign-in shows "Learn why you're not seeing links to GiftsAF's Privacy Policy or Terms of Service" because its branding has a privacy link but no terms link. Add a basic, boilerplate terms page at `giftsaf.com/terms`, the standard kind most sites have and nothing custom, then add the link in Google Auth Platform > Branding. That's a consent-screen change and may need Google's review again, so do it after launch.
- **More shared-list sign-ups (owner, 2026-11-27; ALL-191 took the after-claim ask and the Christmas wording):** a "Continue with Google" button on the shared list (reuse our Google sign-in, not One Tap); say what keeping a list gets you ("we'll remind you before Jim's birthday"); record a "signed up from a shared list" event to measure it (44 shared-list visitors, about 8 sign-ups, Nov 25 to 27).
- **Gifts for pets (owner, 2026-11-28):** a Pet type in "Who are they to you?", so people can keep a list and get gift ideas for a dog or cat. The idea engine would need to know it's a pet (toys, treats, beds, not clothes or sizes), and a pet has no account, address or shared list of its own; gifts ship to the buyer.
- **Manage your people: merge and remove duplicates (owner, 2026-11-28):** a buyer ended up with two Vickis, one added by hand and one from her shared list (#207 now leads the shared-list card with "Link to Vicki" to prevent that). A tool to merge two people into one: keep one name, move the facts, occasions, budgets, saved gifts and the list link, then delete the other. It could also point out likely duplicates.
- **Track it link in emails (owner, 2026-11-28):** only the round screen shows "Track it" today (`trackingLink` in `packages/core/src/tracking.ts`); the shipped and delivery emails could carry it too. Wait for Zinc's answer on Amazon orders first: the loaf pan's link used a different number (17track ZPYAA…) from its tracking number (TBA…), so we don't yet know which link is right to send customers.
- Amazon affiliate link on "buy it yourself" for list gifts only, so people keep Prime and rewards; the concierge stays buy-through-us only, since its idea runs cost us (owner, 2026-11-29).
- A Vercel log drain to keep app events longer than runtime-log retention; wait until real card orders are flowing (owner, 2026-11-29).
- **Keep a copy of a reused list photo (ALL-195 review, 2026-11-29):** an idea that reuses a list gift's bucket photo loses it when the list owner later removes the gift (cleanup deletes the file); copying the file for ideas would keep it on orders, saved gifts and reactions.
- **New gifts on a list shared with you (owner, 2026-11-30):** tell a buyer when someone whose list they've linked (`lists.person_links`) adds a gift. Send at most one email a day per buyer, covering every list that changed, so a burst of adds doesn't flood their inbox. Let them turn it off for each list, and say whose list it is and what was added. Brings people back before the holidays; pairs with friends' lists (ALL-180).
- Drop `needs_address` from the status enum, notification kinds and send-key checks once no row uses it, with the health email's 'waiting on an address' count (ALL-213).
- Re-price a person's open ideas when a list owner changes or stops sharing their address, or the person is linked or unlinked; today those ideas keep their tax estimate until the next run, and the cap bounds it (ALL-214, T116; crosses the lists boundary, T19).
- Ideas put back as `proposed` after an empty run keep the tax they were priced at, even if an address was saved while they were rejected (ALL-214, T116; rare, the cap bounds it).

## A common thread

Ideas 1, 2, 4 and 5 all use the same building block: **a scannable code tied to a gift that someone claims securely.** If any of these move forward, that's the piece to design once and reuse.
