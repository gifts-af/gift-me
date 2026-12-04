# Platform strategy: roadmap and go-to-market

The written source for where the platform is headed and how it reaches people. Two shareable pages present it: the [roadmap](https://claude.ai/artifact/6D9ycNqhN2yGwvHwsWAaiW) and the [go-to-market plan](https://claude.ai/artifact/XXghrwZVuTndZNBvnyhkxg). Live status is in [Linear projects](https://linear.app/allens-forever/projects).

**Status:** draft direction from the owner and Jim (2026-10-24 to 2026-10-25), recorded as D31–D35. Progress last brought up to date 2026-12-04, launch day. Nothing beyond the Gift Concierge MVP is committed. Raw ideas live in [`ideas.md`](ideas.md).

## The message (owner, 2026-12-04)

Every page, deck, post and README carries the same three points:

1. **GiftsAF makes agentic ecommerce real for everyday people.** An AI agent remembers your people, finds the gift, and buys it with your approval.
2. **Safe by design.** Jim and Aaron built it around Aaron's security-first mindset and technical expertise, so anyone can let an agent shop for them safely: you approve every purchase, see the most you'll pay before you buy, and your card stays with Stripe.
3. **Real costs only.** We pass through what it actually costs (the store, shipping and tax, the ordering service, the card fee, the AI), the same costs you'd pay if you had the expertise to do it yourself. No markup, no subscription.
4. **Honest and open, always.** That's why we keep every customer informed at each step of a purchase (no silent states), show the actual costs line by line, and say plainly what happens next when something goes wrong.

**Contact addresses in all material:** `hello@giftsaf.com` for general contact, press and partnerships (and the sender of our emails); `support@giftsaf.com` for help with an account, an order or a charge (also Stripe's support email). Both are received through ImprovMX (`design/operations.md`).

## 1. One platform, three products

| Product | For | Job in the funnel | Status | Lead |
|---|---|---|---|---|
| **Scan-to-gift** | Both | **Get people in.** Our guerrilla marketing: strangers gifting each other out in the wild, so growth comes from people, not ad spend. Fun, public, instant. | Exploring. Linear: "Scan-to-gift" | — |
| **Gift lists** (was "GiftMe"; the platform is now GiftsAF) | The receiver | **Keep them.** A reason to come back for every occasion. | Live at giftsaf.com and free for anyone to sign up (ALL-179); launched to everyone 2026-11-27, and since the 2026-12-04 launch anyone with your list can buy a gift from it (ALL-196): sharing, claiming, the GiftsAF name and logo, a home page that leads with the list and its own tour (ALL-71). Soft launch to friends and family. Linear: "Gift List Sharing", "Soft Launch" | Jim |
| **Gift Concierge** | The giver | **Earn.** Loyal customers automate recurring gifts. | MVP: all six waves done; real orders went through 2026-11-27 (ALL-36). Paying by card with the GiftsAF fee is live for existing accounts since 2026-11-29 (ALL-98 steps 1 and 2); the fee is at cost, shared by everyone (decisions 67, 68). The first real card order passed on 2026-12-03 (ALL-98 step 8). GiftsAF launched 2026-12-04: gift lists are free, the concierge buys by card with your approval, and buying a gift straight from someone's list has shipped (ALL-196). The concierge opens to everyone today (the `concierge_open` setting), once ALL-207's last PR (#273) merges: anyone who signs up gets it, and saving a card turns on gift ideas and buying (ALL-193, decision 67). The Chrome extension is submitted to the Chrome Web Store as unlisted (ALL-65), waiting on review. Linear: "Gift Concierge MVP" | Owner |

- Each product works on its own and gets better with the others. Gift Concierge stays an isolated service that can be used alongside the list app or without it (D31).
- Competitive research shows wishlist apps are crowded and mostly earn from affiliate links. A list on its own isn't the edge. Connecting it to the concierge is.
- **Brand idea: enterprise gifting for everyone, and "we're in this together"** (planning decision 68). Companies pay platforms like Snappy and Goody to remember dates and send gifts automatically. GiftsAF gives the same power to one person and their own people. "Together" is a tone, not ownership: open, honest pricing (every fee shown), and visibly listening, so feature requests and bugs get a quick, real answer.

## 2. Roadmap

No dates (D26). The roadmap page shows broad themes, not tickets (owner, 2026-11-21):

| Now | Next | Later |
|---|---|---|
| **Hands-off gifting works end to end:** remembers the date, suggests, buys on one tap, tracks delivery; paying by card at cost; anyone can start, and a saved card turns on gift ideas | **Ready to grow past launch:** a business set up, a spending page with limits, text messages, privacy review, recipients agree to be gifted | **Gifting on autopilot:** buying without a reply, gift card fallback, season budgets, household sharing, wrapping, native apps |
| **Capture anything, anywhere:** save ideas from any shop, a pasted link or an email, onto a person or your own list | **Lists and the concierge, together:** lists for each occasion, and a loved one's list feeding the concierge's ideas | **Easier to ask, easier to say thanks:** general wishes, photo sharing and a photo of a whole list (ideas 12, 13, 14), Secret Santa and White Elephant, thank-you reminders |
| **Lists people want to share:** one link, family claims gifts, still a surprise; free for anyone; buy a gift straight from someone's list | **A first taste of scan-to-gift:** scan, pay, claim safely; a test on one campus | **Gifts that spread GiftsAF:** buy-me-a-drink clothing, QR cards, plushies, GiftsAF inside AI assistants |
| **Tell people it's here:** the launch story (agentic ecommerce for everyday people, safe by design, real costs only); LinkedIn posts from Aaron's profile, with James Allen and the GiftsAF page as collaborators: Dec 8 (video) and Dec 10 (carousel) | | **Premium that pays its way:** concierge suggestions for your own list, live price and stock, affiliate links |

What each theme holds, product by product (the detail behind the page):

| Product | Now | Next | Later |
|---|---|---|---|
| **Gift Concierge** | MVP: 6 waves (ALL-15 to ALL-41 plus follow-ups), all done; real orders 2026-11-27 (ALL-36). Paying by card with the at-cost fee live for existing accounts 2026-11-29 (ALL-98, ALL-76, D59). First real card order passed 2026-12-03 (ALL-98 step 8). Launched 2026-12-04, with buying straight from someone's list (ALL-196). Opens to everyone today (`concierge_open`) once ALL-207's last PR (#273) merges, with a saved card turning on what costs money (ALL-193, decision 67) | Growing past launch: business entity, spending page (ALL-145), text messages, privacy review and recipient opt-in, recipient-entered addresses, more import sources, a second browser (Linear: "Gift Concierge Public Launch") | "Did you know?" tips pointing to features not yet tried (ALL-126), auto-buy without a reply, gift card fallback, household sharing, gift notes and wrapping, native apps, season budgets, Secret Santa groups (ALL-82), White Elephant gift help (ALL-83), a GiftsAF MCP server so AI assistants can use it for their users (ALL-85) |
| **Gift lists** | Soft launch: done so far are the GiftsAF name and logo, mobile layout, home page and list tour, gifts from any store with name, price and photo read from the page (ALL-10). Sign-up is open and free (ALL-179, decision 63). Launched to everyone 2026-11-27, with one-tap sharing (Instagram Stories card, chat apps) and adding a friend's gift to your own list, which records the source list for creator credit later. Shipped at the 2026-12-04 launch: buying a gift straight from someone's list, by card, with the buyer's approval (ALL-196) | Multiple list types (ALL-7), a loved one's list feeding the concierge's ideas (ALL-77). Done: gifts you save for someone stay yours and are never shared (decision 54, ALL-93) | Thank-you card reminders, premium automation of receiving: the concierge suggests gifts for your own list (idea 7), automatic price and stock for any store link via Zinc (ALL-88) |
| **Scan-to-gift** | Ideas captured | Brainstorm and design the shared building block (scan, pay, claim securely); payments and payouts research | Buy-me-a-drink clothing, QR greeting cards, pay-it-forward plushie and cookie |

## 3. Go-to-market: the funnel

**Scan for fun. Stay to list. Pay to give.** Most people only ever use scan-to-gift, and every scan is free marketing. A steady share find gift lists, and a share of those become loyal concierge customers (D32, D33).

### The primary use case: buy me a drink (D32)
1. A college student wears a cool shirt (or other clothing) with a QR code.
2. Someone scans it and buys them a drink, **any drink**, in seconds and with no sign-up first.
3. It's anonymous through our platform's payment links. The sender can choose to be found with a profile or a selfie.
4. Both now have accounts. The wearer wants more gear, friends want shirts, and both are one tap from starting a gift list.

Party gear (sashes, tiaras) for bachelor and bachelorette parties is a second audience. Different versions (coffee, 21+ only) are planned later.

### Other use cases
| Use case | Product | Where it leads |
|---|---|---|
| Bride and groom party gear | Scan-to-gift | A wedding is the biggest gift list there is |
| Pay-it-forward plushie (our own collectible characters) or cookie, for college students and young moms | Scan-to-gift | Each link in the chain is a new paying user; new characters bring collectors back |
| QR greeting card that can't be stolen from the mail | Scan-to-gift | The sender is a giver, the natural concierge audience |
| The list keeper | Gift lists | Every guest who claims an item visits the platform |
| The forgetful giver | Gift Concierge | Uses the lists of the people they buy for; every gift shows the recipient the platform |
| The family on autopilot | Gift Concierge | Every occasion runs itself, and the picks get better each year |

### Handoffs between products
Each is a designed moment in the product, not left to chance.

| The moment | What we offer | Leads to |
|---|---|---|
| You just bought a stranger a drink | "Start a list in one tap." | Gift lists |
| Someone bought you a drink | "Get your own shirt", "Make a list for your birthday" | More scans |
| You claimed an item on a friend's list | "Let the concierge remember their birthday." | Gift Concierge |
| A concierge gift arrived for you | "Make a list so next year's gift is perfect." | Gift lists |
| You're giving and the person has a list | The concierge suggests gifts from the list | Better ideas |
| Your list's gifts have arrived | A thank-you reminder, with a QR card option | Scan-to-gift |

### Growth loops
- **Wear it:** every shirt or sash in public is an ad, and every scan is a new account.
- **Pass it on:** every plushie or cookie paid forward and every card sent reaches a new person.
- **Share it:** every shared list brings its guests.
- **Give it:** every concierge gift introduces the recipient.

## 4. The final stage: the trust ladder (D33)

Each step earns more trust, so customers share more.

| Step | You share | You get |
|---|---|---|
| 1. Scan-to-gift: a drink for a stranger | A payment | A fun moment |
| 2. Gift lists: a list of your own | What you'd like | Gifts you actually want, and friends' lists |
| 3. Gift Concierge: profiles of your people | Loved ones' dates, budgets, addresses, a few answers | Ideas that fit, on time, one-tap approval |
| 4. Gift Concierge: teach it their vibe | A guided tour of each person's social media, pointing out the posts that show what they're into | Gifting on autopilot, needing less input each year |

How the concierge's intelligence works (matches design §3.1):
- **It learns:** social posts the user shows it, lists, notes and answers become facts about the person, each with its source, all editable.
- **It thinks:** fresh ideas each occasion from everything it knows plus gift history, only things it can buy and deliver on time.
- **It gets better:** approvals, rejection reasons and reactions teach it. A loved one's own gift list feeds it directly once lists connect.

## 5. Launch sequence

| Phase | What happens |
|---|---|
| **0. Friends and family (now)** | Gift lists soft launch; Gift Concierge MVP for the owner, Jim and 1–2 friends; pick one platform name. Paid features (AI and Zinc) are for test and admin users only (decision 53); friends wait until premium is scoped (ALL-76), owner 2026-11-06. Friends join once buyers pay by card and the fee is charged (ALL-98, D59, owner 2026-11-24), which replaces D58 (8). Card payments went live for existing accounts 2026-11-29; the first real card order passed 2026-12-03. GiftsAF launched 2026-12-04; the concierge opens to everyone today once ALL-207's last PR (#273) merges, and a saved card turns on what costs money (decision 67). LinkedIn launch posts follow on Dec 8 (video) and Dec 10 (carousel), from Aaron's profile with James Allen and the GiftsAF page as collaborators |
| **1. Seed a campus** | Free buy-me-a-drink shirts to friends' and family's college networks on one campus. Learn whether people scan, pay and come back. Bridge every scanner to a list. |
| **2. Events and seasons** | Bachelor and bachelorette gear for wedding season, with wedding lists. QR cards for Valentine's Day, Mother's Day, graduations and Christmas. Plushie chains with seasonal characters. Cookie promotions with local bakeries. |
| **3. Convert and charge** | Concierge public launch with premium automation. Offer it to list guests and frequent givers first. Help loyal customers build profiles, including the social media tour, then automate their recurring gifts. Per-gift fees. |

## 6. Money model (D34, D58)
- **Free:** managing and sharing gift lists.
- **A transparent fee per gift (D58, D59):** each gift bought through GiftsAF shows one "GiftsAF fee" line at checkout. The fee is a fixed part (Zinc's $1 plus our average AI and lookup costs and hosting, the infrastructure that runs the app, per completed gift, from cost tracking, ALL-144) plus the actual card fee (2.9% + 30¢), so it's at cost on every gift. Its name links to a breakdown of each part. It covers our costs only and says so: **"At cost, shared by everyone"** (ALL-193; decisions 67, 68); a margin is added as adoption grows. This replaces the premium subscription idea for the concierge. The fixed part started at $2.00 (D61; [gift-fee.md](gift-fee.md)). On 2026-12-04 the AI and hosting parts came down from 65¢ and 35¢ to 25¢ and 20¢, to match what we actually spend. **Today, on a $9.99 gift, the fee is $2.13:** $1.00 ordering + $0.25 AI suggestions + $0.20 hosting (the infrastructure that runs the app) + $0.68 card fee (2.9% + 30¢).
- **Paying by card, no balance (D59, owner 2026-11-24):** the buyer saves a card in GiftsAF once. Each gift is one charge from GiftsAF through Zinc Connect (our Stripe account): the gift, the fee, nothing parked in advance. Store cancels refund everything; returns go through us and keep the fee. Live for existing accounts since 2026-11-29 (ALL-98).
- **Per run (option):** concierge runs people schedule for their own list could carry a small fee that covers our AI cost, instead of or alongside limits (idea 7).
- **Affiliate links (option):** commission on purchases made through GiftsAF, never used to rank or pick gifts (PRD G-5; idea 10, ALL-84).

**What paid features cost us** (estimates from the spikes and ALL-27's spec; Jim, 2026-11-10). Pricing (ALL-76) should cover these with a margin:

| What | When it spends | Our cost |
|---|---|---|
| Reading a capture | Each capture saved from the extension, or "Read it now" | About 2¢ (the `capture_read_estimate_cents` setting) |
| Gift ideas in a round | Once per round, when the round needs ideas (about 1–2 weeks before the order-by date). A round that finds good gifts never runs again | About 40¢: 20–25¢ of AI, mostly web searches, plus about 16¢ of Zinc lookups at 1¢ each |
| A round that finds nothing | Tries again the next day, at most 2 runs, plus 1 more if the buyer adds facts, then stops and emails the buyer | At most about $1.20 in a round's life |
| "Suggest ideas" on a person's page | Each tap | About 40¢ |
| Buying a gift | Each order | Zinc's $1 order fee and the card fee (2.9% + 30¢), both inside the GiftsAF fee (D59). Under stage 1 wallets they came from the buyer's own Zinc wallet (T56) |

Rough yearly cost per buyer: about 40¢ per occasion, so 5 people with one birthday each is about $2, plus captures and taps.

The fee amount is set in D61 (ALL-76). Because rounds that find nothing still cost us, the at-cost fee is cost per completed purchase, not per order. Until then, anything that costs us money (AI calls, Zinc lookups, rounds) is only for test and admin users (decision 53), so pricing also gates opening the concierge beyond us, friends included (owner, 2026-11-06). Taking money also means moving off free hosting plans and making the repo private (ALL-75).

Charging by card (ALL-98, with the fee from ALL-146) is part of the MVP, before friends join (D59).

## 7. What we measure
One number per handoff: scans per item; scans that become a paid gift; scanners who create an account; accounts that start a list; lists shared and guests who join; list users who try the concierge; concierge users who pay; loved ones' profiles filled in per customer; recurring gifts that run with one-tap approval or less. Targets are set after Phase 1.

## 8. Assumptions to test
- Strangers will scan and pay, and it feels fun, not creepy.
- Paying for a drink takes seconds with no sign-up first.
- A payments provider can handle payouts to wearers and the payment rules **[Verify]**.
- People who scan for fun will care about gift lists.
- Loyal customers will fill in loved ones' profiles and walk the concierge through their social media.
- A plushie can be cheap enough to send and still feel collectible, with our own designs.
- One brand ties it together, so people recognize all three products as one place.

## 9. Open questions for the owner and Jim
1. ~~**One name** for the platform, or one per product?~~ **Decided 2026-11-01 (planning decision 44):** one name, **GiftsAF**, at `giftsaf.com` (ALL-14).
2. ~~**One app or two?**~~ **Decided 2026-10-25 (T19):** one app, one account, one repo from the start, built so a product can be split out later. See `design/technical-design.md` §2.2.
3. ~~**Where the list app's code lives?**~~ **Decided 2026-10-25 (T19):** it moves into the gifts-af platform repo when Jim and the owner are ready, keeping its history. **Step 1 done 2026-10-25:** the list app's repo moved to [gifts-af/GiftsAF](https://github.com/gifts-af/GiftsAF). It's built with the same stack, so **step 2 makes it the base of the one platform app (T20)** (ALL-15).
4. **After the concierge MVP, what's first:** its public launch, or connecting it to lists?
5. **Scan-to-gift timing:** it's the front door for go-to-market but last on the product roadmap. Should a small first version come right after the concierge MVP?
6. ~~**What does "own together with our users" mean?**~~ **Decided 2026-11-29 (planning decision 68):** not literal ownership. It means open, honest pricing and responsiveness to features and bugs: "we're in this together".
