# Look and feel (W1-7, ALL-41)

**Status:** signed off 2026-10-28, with no further comments (ALL-41 done). Built into the app in ALL-20 (tokens, sign-in, Home, the list app and the shared list). Revised on 2026-10-26 after the owner's review (product decisions 36–40).

**The answer:** one calm, clean look ("A") for the whole platform. It uses a white background, near-black text, thin grey borders and **one deep-teal accent** for the action that matters on each screen. Every screen shows only what that moment needs. The look lives in one set of tokens (CSS variables read by Tailwind and shadcn/ui), so the list app, sign-in and the concierge all match, and changing a colour is a one-line edit.

This doc is the source every screen ticket builds from (ALL-20 onward). The PRD says *what* goes on each screen; this doc says how it looks and where it sits.

## Why

- **First impressions drive adoption.** A new user should understand each screen at a glance and never face a wall of options. Advanced and premium features come later and stay out of sight until then.
- **The prototype proved the approach.** The GiftsAF list page already shows nothing it doesn't need to. Its *behaviour* carries over in full; its colours and styling were dressing and are replaced.
- **Two looks today.** The list app uses its own stylesheet (`modules/lists/components/gifts.css`, indigo accent), while the top bar and sign-in pages use stock shadcn/ui in black and white. This doc replaces both with one.

## Goals, non-goals and anti-goals

| | |
|---|---|
| **Goals** | One look across the platform. Phone-first. Calm enough to trust with money. Easy to restyle later. |
| **Non-goals** | A logo or brand identity (waits for the name, ALL-14). Advanced or premium screens. A native phone app. Restyling the real app (that's ALL-20). |
| **Anti-goals** | A cluttered first screen. More than one competing button. Decoration that slows the page or pulls the eye away from the main action. Losing any working list-app feature in the move. |

## Principles for every screen

1. **One job, one main button.** Each screen has a single primary action, in teal. Everything else is a quieter secondary button or a text link.
2. **Show only what this moment needs.** Details, settings and rarely used actions go behind a "More" menu, a detail screen or a bottom sheet. Nothing is shown "just in case".
3. **Teal means "act here" or "selected".** It isn't used for decoration, headings or illustrations.
4. **Plain words.** Short labels that say what happens ("Send 1 gift · $42", not "Submit"). Numbers the user cares about (price, date, budget) are always visible on the screen where they decide.
5. **Thumb-friendly.** Tap targets are at least 44 × 44 px. On a phone, the main button sits at the bottom of the screen, within thumb reach.
6. **Accessible by default.** Text meets WCAG AA contrast (4.5:1) in light and dark. Every control works with a keyboard and shows a teal focus outline. Screen-reader labels and live announcements carry over from the list app.
7. **Clickable things look clickable** (owner, 2026-11-26). Every button and link shows it can be tapped, even subtly: a button has a fill or an edge you can see (about 3:1 against the page, WCAG 1.4.11), and a link is underlined or in the teal link colour. A label on a button names the action ("Mark as arrived"), so it can't be read as a status.

## Style guide

### Colours

Light is the default for the mock-ups; the app follows the phone's light or dark setting (light when there's no preference), with a manual switch in the account menu (ALL-20). Pages without an account menu (home, tour, sign-in, request access, shared lists, the list when signed out) show a sun/moon button in the top bar instead (`ThemeToggle`, ALL-74): some phones report dark without the person choosing it, such as battery saver or a dark schedule. A choice from either place is the same setting, remembered on that device. Values are given as hex and as the HSL triples shadcn's CSS variables use. A shared list opens light for a signed-out visitor who has no saved choice, because in-app browsers report their host app's dark setting (Instagram on Android opened one dark on a light phone, 2026-11-27; `lib/share-theme.ts`).

| Token | Use | Light | Dark |
|---|---|---|---|
| `--background` | Page | `#ffffff` · `0 0% 100%` | `#09090b` · `240 10% 4%` |
| `--foreground` | Main text | `#18181b` · `240 6% 10%` | `#fafafa` · `0 0% 98%` |
| `--card` | Cards, sheets | `#ffffff` · `0 0% 100%` | `#18181b` · `240 6% 10%` |
| `--muted` | Image placeholders, quiet fills | `#f4f4f5` · `240 5% 96%` | `#27272a` · `240 4% 16%` |
| `--muted-foreground` | Secondary text | `#71717a` · `240 4% 46%` | `#a1a1aa` · `240 5% 65%` |
| `--border`, `--input` | Borders, input outlines | `#e4e4e7` · `240 6% 90%` | `#27272a` · `240 4% 16%` |
| `--primary` | Main button, selection, focus ring (`--ring`) | `#0f766e` · `175 77% 26%` | `#2dd4bf` · `172 66% 50%` |
| `--primary-foreground` | Text on the main button | `#ffffff` · `0 0% 100%` | `#042f2e` · `179 84% 10%` |
| `--accent` | Soft teal fill (status labels, selected rows) | `#f0fdfa` · `166 76% 97%` | `#042f2e` · `179 84% 10%` |
| `--accent-foreground` | Text on the soft teal fill | `#0f766e` · `175 77% 26%` | `#5eead4` · `171 77% 64%` |
| `--secondary` | Secondary button fill | `#f4f4f5` · `240 5% 96%` | `#27272a` · `240 4% 16%` |
| `--destructive` | Errors, delete | `#b91c1c` · `0 74% 42%` | `#f87171` · `0 91% 71%` |
| `--success` (new) | Saved, delivered | `#15803d` · `142 72% 29%` | `#4ade80` · `142 69% 58%` |
| `--warning` (new) | Needs attention, over budget | `#b45309` · `26 90% 37%` | `#fbbf24` · `43 96% 56%` |

- Status colours are used for small text and icons only, never as large fills, so they don't compete with teal.
- `--success` and `--warning` aren't in stock shadcn. ALL-20 adds them to `globals.css` and `tailwind.config.ts` with the others.
- The `--chart-*` variables are left as they are until a screen needs a chart.
- **Contrast, measured in code** (`apps/web/test/tokens.test.ts` checks every pair below, in both themes, on each test run):

| Text on fill | Light | Dark |
|---|---|---|
| `--foreground` on `--background` | 17.7 | 19.0 |
| `--muted-foreground` on `--background` | 4.9 | 7.8 |
| `--foreground` on `--muted` | 16.2 | 14.2 |
| `--muted-foreground` on `--muted` | 4.4 | 5.8 |
| `--primary-foreground` on `--primary` | 5.5 | 7.7 |
| `--primary` on `--background` | 5.5 | 10.6 |
| `--accent-foreground` on `--accent` | 5.3 | 9.8 |
| `--destructive` on `--background` | 6.4 | 7.2 |
| `--success` on `--background` | 5.1 | 11.4 |
| `--warning` on `--background` | 5.0 | 11.8 |
| `--success` on `--success-soft` | 4.9 | 8.5 |
| `--warning` on `--warning-soft` | 4.9 | 9.8 |
| `--card-foreground` on `--favorite` | 16.9 | 14.5 |
| `--muted-foreground` on `--favorite` | 4.6 | 5.9 |
| `--primary` on `--favorite` | 5.3 | 8.1 |
| `--success` on `--favorite` | 4.8 | 8.7 |

- **A favorite gift's card** uses `--favorite` (`hsl(48 100% 95%)` light, `hsl(45 45% 12%)` dark) instead of `--card`: a faint yellow tint, with a filled `--sticker` star outlined in `--foreground` (planning decision 69, ALL-190).
- **Grey text never sits on the grey fill.** `--muted-foreground` on `--muted` is 4.4:1 in light, just under AA, so text on `--muted` (banners, image placeholders) uses `--foreground`. Icons there may stay grey (3:1 is enough for icons).

### Type

- **Font:** the device's system font (`system-ui, -apple-system, "Segoe UI", Roboto, sans-serif`). It looks native, loads instantly and matches the prototype. Geist (used by the sign-in pages today) is dropped.
- **Sizes** (phone; the same on a computer):

| Role | Size / weight | Example |
|---|---|---|
| Screen title | 22 px / 700 | "Mom's birthday" |
| Section heading | 17 px / 600 | "Ideas" |
| Body, inputs | 16 px / 400 | 16 px keeps iPhone from zooming into inputs |
| Card title, price | 15 px / 600 | "Le Creuset mug set", "$42" |
| Secondary and meta | 13 px / 400, muted | "She mentioned her mug chipped" |
| Labels and pills | 12 px / 600 | "Pick by Mar 5" |

- Prices and dates use tabular figures (`font-variant-numeric: tabular-nums`) so columns line up.

### Shape and spacing

- **Corner rounding:** `--radius: 0.75rem` (12 px) for cards, buttons, inputs and sheets; 8 px for images and small controls; fully round for pills.
- **Borders over shadows:** a 1 px `--border` line. Cards get no shadow; only floating layers (menus, sheets, dialogs) get a soft one.
- **Selected state:** a teal border with a 1 px teal ring, plus a filled teal check.
- **Spacing:** Tailwind's 4 px scale. 16 px page margins on a phone, 12 px between cards, 24 px between sections.
- **Icons:** lucide (already installed), 20 px, in the text colour. Icons go next to a label, never alone, except standard ones (back, close, more).

## Money notice (decision 53, ALL-94)

Every action that spends real money says so, right next to the action and always visible, with no hover or menu needed. It's a short line on `--warning-soft` with `--warning` text and `role="note"`, giving a rough cost from settings in plain words ("Each gift costs its price plus Zinc's $1 order fee"). It no longer starts "Alpha:": the owner doesn't want money notices to shout the testing stage (ALL-114, done in ALL-116). The wording lives in `packages/core/src/paid-features.ts`. People without paid features don't see the notice or the action. Where that would leave them wondering, a plain muted line says why. Hold emails state the cost the same way, as a plain line under the button.

## Tone in emails (owner, 2026-11-08, ALL-116)

Bad news is told with care. The email says sorry plainly ("We're sorry", "Sorry for the hold-up"), says what it means for the buyer, says what was or wasn't charged, and ends with "What happens next". Any good news, like another gift on its way, gets its own line. When it isn't our doing (nobody chose a gift), there's no apology, but it still says what happens next. When several things go wrong in one round at once, they go in one summary email with a row and a link for each, not one email each.

## Names ending in "s" (Jim, 2026-11-29)

A name that ends in "s" takes only an apostrophe: "Kyle Hayes' list", not "Kyle Hayes's list". Every screen and email builds a name's possessive with `possessive()` from `packages/core`, so never write `${name}'s` by hand.

## Phone and computer

One responsive website, designed phone-first and installable to the home screen (ALL-20). No separate app.

| | Phone (under 640 px) | Computer (640 px and up) |
|---|---|---|
| Layout | One column | Content in a centred column, at most 640 px wide |
| Main button | Fixed to the bottom, full width | Inline, under the content |
| Top bar | Logo, Get, Give, account menu (fits 320 px, T58) | The same. Back links live in the page, not the bar |
| Grids | One card per row | **Only home and the gift list** widen (up to 1024 px): 2 cards per row from 768 px, 3 from 1024 px |

**Back links keep your place (ALL-131).** A back link ("‹ Mom", "‹ Settings") and a detail screen's Save open the page you came from as usual, fresh, then put the row you tapped back where it was on the screen and focus it, as the browser's Back does. They wait for that row if the page is still loading, and stop if you start scrolling. They don't go back in history, which can show the page as it was before you saved, so the phone's Back from the person's page still steps back through the detail screen. Reached any other way, say from an email link, they open the page at its top.

- **Approving** happens mostly on a phone, from the approval email, so the approval screen is designed for the phone first.
- **Capturing** happens on a computer, in the Chrome extension's popup (about 360 px wide). It uses the same tokens.

## How the products connect

The gift list and the concierge each **work on their own**, and are linked lightly so together they're better than either alone (owner, 2026-10-26; T19).

- **Get and Give** are the two sections, in the top bar on every signed-in page (T58). **Get** (`/lists`) is your list. **Give** (`/give`) has a **"You"** card first, then your **people**. You land on your list after sign-in, or on Give if this browser last used it (T98); someone who signs up from **Get started free** lands on Give. Until a card is saved, Give has one card at the top (ALL-193): "Add a card to start getting gift ideas" / "Saving a card buys nothing. We'll find ideas for your people's upcoming occasions, and you approve every gift." / **Add a card**, which opens Stripe's card page and comes back to Give with a one-time "Card saved" line. With card payments paused it reads "Gift ideas are paused right now" with no button. While the concierge is closed (`concierge_open` 0), someone without access sees "The concierge isn't taking new people right now. Your people and lists are free as always." with no form.
- **Add Extension** sits in the top bar of every signed-in page, beside the account menu, on desktop Chrome, Edge and Brave only, and only while the extension isn't installed (the page pings it; any answer means it's there). Hovering or focusing it says what the extension does; it opens the Chrome Web Store in a new tab.
- **Each product stands alone.** Someone who only uses lists never has to set up the concierge: "People" shows a quiet one-line "Add someone you buy for" empty state, not a setup wizard. Someone who only uses the concierge sees one small "You" card inviting them to start a wish list.
- **Links between them are low-key** and appear only where they help, never as prompts or pop-ups. For example, a person's profile can later show their own shared list when they've linked their account (T19's `people.linked_user_id`). These come with the screens that need them, not in the MVP mock-ups.
- **People cards** show an avatar (their photo, or their initials on a tinted circle), their name, the next occasion, and where ideas come from: "Their own list" when you've linked their shared list, otherwise "No list linked". Without a birthday the card offers "Add birthday" (ALL-21, T41).
- **Products keep their own paths** (`/lists`, `/concierge`, design §2.2). Share links (`/share/…`) work signed out; signed-in viewers get Get and Give, signed-out visitors don't (T78).
- A list-only user who signs in later lands on their list, one press from Give.

## UI kit

- **Tailwind CSS plus shadcn/ui** (T15), in shadcn's "new-york" style, with the tokens above in `apps/web/app/globals.css`. Already installed: button, card, input, label, checkbox, badge, dropdown-menu.
- **Expected additions** **[Claude's call]**: `sheet` (bottom sheets for "reject with a reason" and "More"), `dialog` (claim a gift), `textarea`, `skeleton` (loading states) and `sonner` (short "Saved" messages). Each is added by the ticket that first needs it, not up front.
- **Buttons and links that look like buttons use `Button`** (`components/ui/button.tsx`): a link is `Button asChild`, and a dialog's opener is `DialogTrigger asChild` around a `Button`. Main size 48 px tall with 16 px text, small 44 px with 15 px, weight 600. The exception is the pictures of buttons in the tour previews, which can't be pressed.
- **Dropdowns use `NativeSelect`** (`components/ui/native-select.tsx`, ALL-109): the phone's own picker, styled to match `Input` with a chevron. iPhone Safari otherwise draws a plain `<select>` grey next to white text boxes.
- **Forms are cards:** each group of fields sits in the same bordered card, and a group that's all optional says "Optional" once in its heading (the person form, ALL-109).
- **The extension** (ALL-22) uses the same Tailwind setup and copies the token block, so it matches the app.
- **Email** (ALL-23) can't use the app's CSS. Approval emails are plain: at most 600 px wide, system font, white background, one teal button per email, and inline styles.

## Text that changes or is centred (ALL-32)

No short leftover wraps: a line that would spill one or two words onto the next line is rewritten or split into whole lines on purpose, especially when centred. Text that changes in place (a countdown, a balance) uses tabular figures and a fixed line break so it doesn't jump. Example: the Zinc connect status is two fixed lines, "Waiting for you to click Allow…" and "Code expires in 14 min" (`mockups/ALL-32-settings.html`).

**Button text stays on one line** (owner, 2026-12-05). `Button` and the extension's `btn-*` and `chip` classes set `whitespace-nowrap`; never override it with `whitespace-normal`, and keep names off buttons ("Add to your people", with the name in the text around it), since a long name won't fit. A label that doesn't fit gets shorter, or the button gets the full width (stack two buttons rather than squeeze them side by side). Put the explanation in the text above the button, not in its label. A button that holds content rather than a label, such as a fact row on What we know, marks that content `data-wraps`, and it may wrap. `phoneLayoutProblems` (`apps/web/e2e/phone-layout.ts`) fails a layout test whose button label wraps or spills out, and `pnpm gallery` lists any it finds on every screen in `gallery/wrapped-buttons.txt`.

Headings in the app and in emails use balanced wrapping (`text-wrap: balance`, Tailwind `text-balance`), and paragraphs avoid a lone last word (`text-wrap: pretty`, Tailwind `text-pretty`). The email shell (`apps/web/lib/email-layout.ts`) sets both as inline styles, so every email gets them; keep headings short too (owner, ALL-32 email review).

## Buttons before the page has loaded (ALL-110)

A button in the server's HTML shows before its click handler is attached, and a tap in that gap does nothing. So every button looks faded until the page's JavaScript has loaded:

- **`Button`, `DialogTrigger` and `Switch` do it for you.** A submit button is `disabled`, so an early tap can't send its form the browser's own way (ALL-60). Any other button gets `aria-disabled`, so a keyboard can still reach it. `Button asChild` (a link) is left alone, because links work before the page loads.
- **A plain `<button>` or another Radix trigger** that's in the server's HTML needs the same: `aria-disabled` from `useHydrated()` (`apps/web/lib/use-hydrated.ts`), plus an `aria-disabled:opacity-45` style.
- **`Input` and `NativeSelect` whose value lives in state** (`value=`) are off until then too. Text typed before it shows but never reaches state, and the next keystroke wipes it (ALL-106, ALL-161). One that keeps its own value (sign-in, `defaultValue`) loses nothing, so it stays on and password managers can fill it.
- **A plain `<input>`, `<textarea>` or `<select>`** with its value or tick in state needs `disabled={!hydrated}` itself, if it's in the server's HTML.

## Editing and saving (owner, 2026-11-16, ALL-115, T71)

**Save as you go.** Changing something that already exists saves it straight away, with no Save button: a choice (a select, a switch) saves when it's made, and a text field saves when you leave it. A small "Saved" tick confirms it. If the save fails, the error shows under the field and what was typed stays.

**One Save only where the pieces mean nothing apart:**
- **Creating something new** (add a person, add a gift): one form, one teal button that names the action ("Add Sam").
- **Fields that are only valid together**, like a shipping address: one Save for the group.
- **Money or anything that can't be undone:** an explicit button, plus a confirm where it's needed.

**Screens where you mostly look and change one thing at a time** (Settings, and a person's page since ALL-127) are a list of rows. Each row shows its current value and opens its own detail screen, the way phone settings work. A single choice (like the time zone) can instead open the browser's own picker right on its row and save when picked. The list itself has no main button.

**Where a new setting goes:** in the Settings section it belongs to (You, Reminders, Gift ideas, Paying for gifts) as a row with its value. A new section only when none fits.

**Settings for everyone (ALL-193):** with the concierge open, Reminders, Gift ideas and Paying for gifts show for every account. Without a card, Paying for gifts reads "No card · Add a card", and a line under the group says "Gift ideas and reminders start once you add a card." Removing the card asks first: "Remove your card? Gift ideas and reminders stop until you add one. Gifts on their way still arrive.", plus how many approved gifts not yet ordered will need a card again, with [Remove card] [Keep it].

### My list (ALL-127, T74)

My list saves as you go too, with no Save button and no "Unsaved changes" bar. What a signed-in list owner sees:

- **Adding a gift** saves straight away.
- **Removing a gift** hides it and shows "Removed {gift} · Undo" in a bar at the bottom for 6 seconds (`UNDO_MS`). Focus moves to Undo and a screen reader hears "Removed {gift}. Undo available." The 6 seconds wait while Undo has focus or the pointer is over the bar. Undo puts the gift back in its place and focus on the heading. The remove is only sent when the 6 seconds are up, so Undo never reaches the server and a friend's claim on that gift is never lost. It's sent sooner when a second gift is removed (Undo moves to the second), when the page is left in the app, when the tab is hidden or closed (the bar goes then), and when Sign out is picked (Sign out waits for it, up to 3 seconds).
- **An add during the 6 seconds** saves the gifts on screen plus the held one, in its old place.
- **One save at a time**; a change made during a save goes in the next one.
- **Under the title**, next to the count and total: "Saved", "Saving…", or "Couldn't save" with "Try again". A failed save keeps every gift on screen.
- **Changed somewhere else:** if another tab or device saved first, this tab's save is refused. It loads the latest list, puts its own new gifts and any held remove back on top, saves once more, and says "Your list changed somewhere else. We've loaded the latest." If that's refused too, it shows "Couldn't save".
- **Leaving:** the browser warns before closing the tab only while a save is on its way or has failed, including one started as the page was left in the app. In-app links and Sign out ask only after a failed save.
- **Back to a page the browser kept** (back/forward cache): the page shows the list as it was. Its next save is refused as stale and merged like any other, with the notice. Accepted rather than reloading it **[Claude's call]**.
- **Under the add box, on iPhone and iPad only:** the shortcut tip, in the same card as the Home Screen tip (`components/app-shell/tip-card.tsx`: icon tile, heading, one line, a teal button and an outline **Not now**; owner, 2026-12-06): "Found something in Amazon or Safari?", "Tap Share → **Save to GiftsAF** and it lands right here on your list.", **1-min setup**. Drawn by the server for an iPhone so nothing moves, for the iPhone Shortcut (ALL-220). The button opens the how-to page, `/iphone-shortcut` (ALL-223), not iCloud: a title ("Save gifts from any app"), one line on why, a teal **Get the shortcut** (the iCloud link, same tab) under it and again at the end, then three numbered steps, each with a small drawn picture of the iPhone screen (no screenshots, no Apple logos; teal outlines what to tap): **Add Shortcut** in the Shortcuts app; Share → **View More** → **Save to GiftsAF**, with the tip that **Edit Actions** pins it to the top rows; and staying signed in to giftsaf.com in Safari, since the Shortcut opens Safari. Signed in, step 3 says "You're signed in here, so you're set."; signed out, it offers **Sign in** and **Create a list** (outline buttons), each coming back to the page. Opened from the Home Screen app, step 3 instead says the shortcut opens Safari, which keeps its own sign-in, so sign in to giftsaf.com there too: iOS opens our own links inside the app, so there's no button for it. Everyone gets a link back to My list. Step numbers use the yellow tag colour so teal stays for what you tap. Mock-up approved by the owner 2026-12-06 on ALL-223. The page answers 404 while the setting is empty or not an iCloud link. Live since 2026-12-06; hidden whenever `iphone_shortcut_url` is empty (`design/operations.md` > iPhone Save to GiftsAF Shortcut). Other phones and computers don't see it: Android has the Share menu once GiftsAF is on the home screen, and computers have the extension. It goes for good once My list is opened through a share on an iPhone or iPad (`/lists?add=` from the Shortcut, or the share target's parameters), which means the Shortcut is installed, or once its **Not now** is tapped (ALL-223). Signed in, that's remembered on the account (`profiles.iphone_shortcut_hidden_at`), so the server never draws it and it stays gone on other devices; a guest's is remembered on the device (localStorage), and the line waits for that answer instead of showing and vanishing. A guest who has it hidden and then signs in carries that to the account. The Shortcut always opens Safari, which keeps its own storage apart from GiftsAF on the Home Screen, so for a guest the Shortcut hides it in Safari only; Not now covers the rest.
- **The Home Screen tip, one per phone:** the "Add GiftsAF to your Home Screen" card (ALL-57) shows on Give and, under the add box, on My list. Every tip uses the same card; only the words and actions differ, each heading leads with what you get, and its two buttons stay on one row down to 320 px (under 360 px they start under the icon, using the card's full width, since each phone draws its own font). On Android, My list leads with sharing: "Add gifts from any app", then "Add GiftsAF to your Home Screen and it shows up in your Share menu." beside **Install** when Chrome offers its own install dialog, or the menu steps ending "and it shows up in your Share menu". On an iPhone or iPad, My list shows it only where the iPhone shortcut tip above doesn't (hidden, used, dismissed or the setting empty), with the usual Share-button steps, so the two never show together. Never when opened from the Home Screen, never on a computer. **Not now** (an outline button) is per device and shared by both tabs, so dismissing it on one hides it on the other until `install_tip_snooze_days` passes.
- **Gifts carried over from before signing in** save themselves when the list opens.
- **Guests** are unchanged: there's nowhere to save to, a remove is immediate, and they're warned before leaving with gifts on the list.

**Getting a product in from a phone (ALL-220).** No native app, three ways in:

- **A shared link:** `/lists?add=<shared text>` (the iPhone Shortcut) or `/lists?url=…&text=…&title=…` (Android's Share menu, through the manifest's `share_target`, once GiftsAF is on the home screen) opens My list with the link in the box and looks it up. It then stops at the gift's details, filled in, for one tap on **Add to list**: a link in the address can come from anyone, so it never saves a gift by itself. A link already on the list says "That's already on your list." instead. The link is found inside messy share text (`modules/lists/lib/shared-link.ts`): the first http(s) link, with quotes, brackets and punctuation stuck to its end trimmed; a store's product link wins over others (an app's share text can carry a link to the app); `add`, then `url`, `text`, `title`. Text with no link goes in the box with "We couldn't find a link in that. Paste the product link." The parameters leave the address once read, so a refresh adds nothing. Signed out, the same happens on the guest list.
- **A copied link:** where the browser already lets the page read the clipboard (Android Chrome after a one-time Allow), a store product link that isn't on the list (an Amazon product by its ASIN) is offered in a teal banner, "Add <name>?" with **Add** and **Not now**; Not now isn't asked again for that link on this device (stored without its tracking tags). Nothing else copied, such as a sign-in link or a document, is offered or stored. Elsewhere (iPhone Safari) a **Paste link** button beside the box reads it on a tap; under 360 px wide it sits on its own line under the box. No button where the browser can't read the clipboard, and nothing on load ever makes the browser ask.

### Sizes and favorites (T99)

This is a row under You for someone with a list: "Not added", "3 saved, 1 shared", "3 shared" or "Couldn't load". Its screen has eight boxes in a fixed order (Shirt or top, Pants, Dress, Bra, Shoe, Ring, Hat, Favorite color; Bra added in ALL-189), each with a Share switch that stays off until the box has something in it, then Save and Remove all. Under the title it says: "Optional. Shared ones are shown to anyone with your list link when they go to claim a gift."

**The sizes panel** is a muted rounded box under the gift name in "Going to buy it?" and in the claim box on someone else's list: "Sam's sizes" (or "Their sizes") and the items that fit the gift, such as "Shoe: 10.5 · Favorite color: Green". It shows only what its box had when it opened, so sizes that arrive late never push the buttons down under a thumb; with none, the box looks as it always did. A name that matches a kind shows only that kind and favorite color; with no match it shows everything shared (T99).

**Asking on add (ALL-184).** When a gift added on My list has a name that matches a size you haven't saved (the same matcher), a muted card under the add panel asks "Add your shirt or top size?", says "Optional. Anyone with your list link will see it when they go to claim, so they get the right one.", and has the size box, Save and share, and Not now. A screen reader hears that it appeared; Not now puts focus on the heading. "Save and share" stores that size with its Share on, only if it is still empty (a size saved meanwhile is never overwritten), leaving the others as they were, and the card says "Saved and shared. Anyone with your list link will see your shirt or top size when they go to claim." with "Change it in Settings". Not now hides it, and that size isn't asked again for that account on this device (T100). Favorite color is never asked this way. A later add that asks for another size replaces the card; one with nothing to ask leaves it, so a half-typed size isn't lost. It goes when the page is left. Gifts added from the extension don't ask.

## Gifts in progress

**Every gift round that can still change, or has a gift on its way, is one row that opens its round page** (`/rounds/<id>`). Nothing shows when there are none, or when they can't be read.

- **Give:** one summary row above People, like a Settings row (ALL-187): "Gifts in progress", then the count and how many need you, "6 · 2 need you" ("1 needs you"; just "6" when none do). The "need you" part is amber (`--warning`) so it still stands out. It opens `/gifts`.
- **Gifts in progress page** (`/gifts`, back to Give): a row per round for everyone: "Jenn · Christmas" and its status line. What needs the buyer comes first, then the nearest ship-by day (or occasion, once it's bought). With none it says "No gifts in progress."; when they can't be read, "Couldn't load your gifts. Try again." (Give then shows no row rather than a count that could be wrong).
- **"Need you"** means the buyer can move the round on: a fix, ideas waiting for a choice, "No ideas found yet" (the no-ideas email asks them to add something), an address, money or setup to add, "No ideas left" or "Needs a look". "May arrive late" is amber but not counted: there's nothing for the buyer to do. It's the status line's own flag (`needsBuyer` in `modules/concierge/rounds/progress.ts`), the same one that orders the list.
- **A person's page:** the same rows under the header (and under the list prompt), named "Christmas gift".
- Rows are links at least 44 px tall with a chevron. The words say the status; the colour only repeats it.

| Status line | When | Colour |
|---|---|---|
| Looking for ideas | No ideas yet, and we're looking | Muted |
| No ideas found yet | The no-ideas email went, and none since | `--warning` |
| Needs an address | A gift held for an address (missing, or the store couldn't use it). A round before its ideas never asks for one (T115) | `--warning` |
| Check the address | A gift held for an address, and the person has one now: saving it places the gift | `--warning` |
| No ideas yet | None yet, and why couldn't be read just now | Muted |
| 3 ideas ready · Choose by Tue, Dec 15 | Ideas the buyer can still pick. "Ideas ready", or only "Choose by", when their list couldn't be read | `--primary` |
| No ideas left | Waiting for a choice, but every idea is taken or no longer shared | `--warning` |
| Waiting on your Zinc balance / payment setup | A gift held for money, or for Zinc or a phone number to be set up | `--warning` |
| Needs a fix · Choose by Tue, Dec 15 | An order failed or the store cancelled it, with time left | `--warning` |
| Needs a look | The round needs the buyer and none of the above fits | `--warning` |
| Waiting to order | Held for a reason on our side (ordering off, or not paid, outranks every other reason), or for an address that is shared now and placed at the next daily look | Muted |
| Confirming your order | Sent to Zinc, not confirmed by the store | Muted |
| Ordered | Bought; not all shipped | Muted |
| May arrive late · due Sun, Dec 27 | Expected after the occasion, and that day hasn't passed | `--warning` |
| Shipped · due Mon, Dec 14 | Everything on its way has shipped ("was due" once that day has passed) | Muted |
| Delivered | Everything has arrived, until the round is complete | Muted |

A line is never false. With several gifts, the one that most needs the buyer wins (one exception: a held gift next to one being confirmed says "Confirming your order", since which hold it is can't be read then), and Shipped or Delivered is never said while another is unfinished. "Choose by" is the day before ship-by, and a round nobody can buy from any more, or that a date change ended (T92), leaves the list; a gift already set keeps its row and its own date. A bought gift leaves `gift_progress_days` (14) after it was delivered or, when nothing says it was, after the later of the occasion and its due day. The rules are the round screen's own (`modules/concierge/rounds/outcome.ts`). One person whose list or address can't be read never hides the rest.

## A person's page (ALL-127)

**Birthday (ALL-182)** is a row under You for someone with a list. Its screen has month, day, Save and Remove. After Share on My list, someone with none saved sees a small "No birthday saved. Add it (optional)" on the save-status row. It never moves the list; phones drop "(optional)" and hide "Saved" while it shows. The "Share your list" box shows the same link under its options, from the moment it opens; tapping it closes the box (ALL-189).


**A person's page is a short list of rows.** Each row shows its value and opens its own screen, like Settings (T71). What we know became a row too (ALL-186), so the facts no longer spill down the page. There's no Edit form on the page any more. On a computer it's the same centred column. Plan: [`plans/ALL-127-save-as-you-go.md`](plans/ALL-127-save-as-you-go.md).

| On Mom's page (`/people/[id]`), top to bottom | Shows | Opens |
|---|---|---|
| Header | Photo, name, "Mother · next occasion", where ideas come from, the readiness banner. A failed photo from the Add form says so here | — |
| Add a card | Only until a card is saved (ALL-193), where Gifts in progress would sit: "Add a card to start gift ideas for Mom", "Saving a card buys nothing. You'll get ideas before their birthday and approve every gift.", **Add a card**, which comes back to this page | Stripe's card page |
| Their list | At the top, for someone with a linked list: "Mom's GiftsAF list", a "See their list" button and photos of up to 3 unclaimed gifts, each opening the list at that gift. Unlinked, the paste-a-link prompt | Their list |
| Gifts in progress | Only when there are some: one row per open round (see Gifts in progress) | The round |
| What we know | "12 facts" (the ones in use), "1 fact" or "None yet", plus " · 2 to read" while captures wait to be read | What we know |
| About Mom | "Mother · Birthday Mar 14" (no birthday: just "Mother") | About Mom |
| Occasions | Each occasion with its switch, date and order-by date, as rows | Switches save when flipped |
| Gifts: Budget | The base and occasion amounts (ALL-120) | Budget |
| Gifts: Saved gifts | How many, or "None" | Saved gifts |
| Gifts: Past gifts | Only when there are some; no value | Past gifts |
| Gifts: Their list | Only with `list_link_card_enabled` off: "Linked" or "Not linked" | Their list |
| Gifts: Shipping address | The street, "Something's missing", a shared list's city, or "Not added" | Shipping address |
| Gifts: Gift ideas | How many ideas the last on-demand run saved, or "None" (ALL-27) | Gift ideas |
| Delete Mom | Behind a confirm, as before | — |

**About Mom** (`/people/[id]/about`) is one screen where each field saves on its own, with a small "Saved" by it and no Save button (the shared `useAutosave` hook):
- **Photo:** the photo picker, which saves on pick.
- **Name:** saves on leaving the field, on Enter, or on leaving the page in the app. An empty name shows "Enter a name." and keeps the saved one.
- **Who are they to you?** The phone's own picker; saves when picked.
- **Birthday:** month and day save together **when you leave the date fields**, so a date passed through on the way to another is never saved (a passing date could let the daily tick start a round). On an iPhone, closing the month wheel moves focus nowhere, so the date then waits 1.5 s (`DATE_SETTLE_MS`) for the day to be picked before it saves. Only a real date saves; "February 31" shows "That date doesn't exist." Changing it moves the same occasion, so an open round stays. Clearing the fields saves nothing; **Remove birthday** (with a confirm) removes it and the birth year. The year stays off until a date is saved, and saves on leaving it.
- **Anniversary:** the same, without a year, with **Remove anniversary**. Offered for anyone, so changing a relationship never drops one.
- Every field is off until the page has loaded (ALL-110). None of these saves touches a round. No round waits for an address any more (T115); saving one places a gift held for it.

**Gift ideas** (`/people/[id]/ideas`, ALL-27) is where a buyer asks for ideas without waiting for a round:
- **Top:** a "Suggest ideas for Mom" button with the money notice always visible beside it ("Suggesting ideas uses AI and live product lookups, which cost real money: usually about 40¢, at most $1", from settings; the style of [Money notice](#money-notice-decision-53-all-94), no "Alpha:"). Tapping it returns at once and the run goes on in the background (ALL-212), so the buyer can leave: while the person's last run is going on, the button is off and a line says "Finding ideas for Mom. This can take a minute or two. You can leave this page; they'll be here when you come back.", on return too, and the screen checks back every `idea_run_poll_ms` until the ideas are in. The person page's Gift ideas row reads "Finding…" meanwhile. A last run that found nothing or failed shows the same line a tap used to ("We couldn't find anything suitable this time." / "Couldn't get ideas. Try again."). With no button, a line says why: "Suggestions are switched off right now." while the engine is off (`idea_engine_enabled` = 0), or, for a buyer without a card, "Add a card to get gift ideas" / "Saving a card buys nothing. Then you can ask for ideas here any time." with **Add a card** (ALL-193). A buyer past `idea_ondemand_runs_per_day` is told "You've asked for ideas 3 times today. Try again tomorrow."
- **A run that finds nothing:** a plain line, never a blank. "Tell us a bit about them first" (with an "Add something" link to What we know) when there are no facts, "We couldn't find anything suitable this time", or "Couldn't get ideas. Try again."
- **Each idea** is a row: the title (a link to the product), the price including shipping, estimated tax and the order fee, and the store ("$74.00 · Amazon"), "Arrives by Dec 10 if ordered today", and a one-line reason it fits. At most one idea per run is over budget, and it carries an **Over budget** label (also shown in the round emails). With no budget, nothing is labelled.
- **Gifts from their list** among the ideas show **Buy** for a card buyer, which opens the same Buy page as the shared list (ALL-207). A list gift that's gone, no longer shared, claimed by someone else or already bought shows no Buy.
- **AI ideas** with a store link also show **Buy**, the filled teal button above Save (the direct buy, ALL-207). The Buy page opens in place of the screen. An idea whose product is already on one of the buyer's orders for this person, still on its way, reads **Ordered** instead, and Buy comes back once that order has arrived, been cancelled, or failed and been dealt with. Hidden while `direct_buy_enabled` is 0.
- A new run adds to the earlier ideas (T119): its own come first, then the earlier ones still on offer. A product it finds again shows once, at the new price, and one since bought or rejected drops off. One whose arrive-by date has passed drops off too (T120); one with no date (the person has no occasion) stays. Ideas made inside a round aren't shown here.

**Saved gifts, Their list and Shipping address** moved to screens of their own (`/people/[id]/saved-gifts`, `/list`, `/address`), unchanged inside, each with a back link to the person. **Saved gifts** shows **Buy** beside Remove on a saved gift with a link (the direct buy, ALL-207); a gift saved with no link gets no Buy. The Buy page opens in place, Remove is locked while Buy checks a price, and a bought gift reads **Ordered** and stays saved. Hidden while `direct_buy_enabled` is 0. The address keeps its one Save (fields only valid together) and its 300 s time limit, since saving it can place held gifts. The "Add an address" email's old link (`/people/[id]?address=open`) lands on the address screen with the form open, and Home's "Add birthday" opens About.

**Pages kept in the background:** Next keeps visited screens in the page, hidden. Leaving About saves a change still waiting (a bad one is dropped), and leaving the address screen closes its form, so coming back shows what's saved.

## Approval screens (ALL-29, T80 to T85)

Mock-ups: [ALL-29 approval](https://claude.ai/artifact/UB35r46GYrCddcLj2Frxhh), owner-approved 2026-11-22, on top of ALL-41's signed-off screens. The pages are plain app URLs that only read when loaded (T80); built for the phone first, with 44px tap targets.

| Screen | URL | What it shows |
|---|---|---|
| Round screen | `/rounds/<id>` | The round's ideas: photo (or the gift icon), title, store, full cost, arrive-by date, the reason it fits. Tick one or more; a bar shows "n picked" and the total against the budget, and "Buy n gifts" continues. An optional **Your budget** field appears only when the round has none. **None of these** opens a sheet with reason chips ("Already has one", "Not their style", "Too pricey", "Too generic") and an optional text; "Already has one" asks "Which one?". With no search left the sheet first says "No more new ideas this time" and the ideas stay buyable. Ideas that came back because a new search brought nothing have a line above them, the same as their email's first: "We didn't find anything new. These are still here if you want one.", or "We couldn't finish looking. These are still here if you want one." when it broke off on our side (ALL-167); on Home and the person page they are "N ideas ready · Choose by ..." like any. A round told that no gift can arrive in time says "It's too late to send a gift in time" and has left Home and the person page |
| List gifts | same | **From their list** comes first. A gift someone else claimed is greyed out; one whose list stopped being shared says "No longer shared"; one from a store Zinc can't buy from, or with no saved price at a check-only store, says **Buy it yourself** and links to its product page (`rel="noopener noreferrer"`). A check-only store's gift is labelled "Price from their list". For a card buyer, each gift we can buy also shows **Buy** beside "Buy it yourself", and the section's line reads "Buy here, or at the store." Buy opens the Buy page with **For** set to this round's occasion (ALL-207). A gift the buyer claimed by hand reads "You claimed this" and still has Buy; "Already on one of your orders" means it's already bought |
| Over-budget sheet | same | "Yes, pick it" or "Keep within budget". Picks past the over-budget allowance can't continue; the bar says so |
| Confirm page | `/rounds/<id>/buy?ideas=…` | Each idea's photo, title, store, arrive-by date; estimate with shipping and tax, Zinc's order fee, "never more than $cap"; **Ships to** (the recipient, you, or another address; city and state only for a shared address). With no address for the person, the row reads "Add <Name>'s address" and looks tappable; it, or Buy now, opens **Where should it go?** with the address form under "<Name>'s address" (or under "My address" when Settings has none), "We'll save this as … when you buy", then **Ship here**, then Buy now. The gift note is kept, and nothing leaves the page. Under **Another address**, "Save as <Name>'s address" starts unticked (T115); an optional gift note; the Zinc balance; the money notice; one **Buy now · about $total** button (**Buy anyway** and how far over, for an over-budget idea). Opening it buys nothing. **For a card buyer, the figures follow the ship-to (T116):** each tap of **Ship here**, and each switch between the person, **My address** and **Another address**, re-prices the tax for that place, so the gift's figure, the Total, "never more than" and the budget line update in place (an over-budget result shows **Buy anyway**; one past the allowance can't be bought). Buy now is disabled while the new figures load. No new element: the same rows, new numbers. A wallet buyer's figures stay as saved |
| Fix page | `/rounds/<id>/fix/<orderId>` | What happened in plain words. Price up: **Check today's price** (with the money notice), then old and new totals and **Buy at about $new** (once per gift; then "See all ideas"). Not available any more ("It isn't available any more"), failed, too late: the next-best idea with **Buy this instead**. Address problems: the same gift to you, another address, or the person's own address. When it's the round's only gift still in play, **Pick a different gift** (outline, with "Drops the <gift> (it can't be bought again this time) and lets you choose from <name>'s other ideas, or ask for new ones."; no bracket after an address or card problem) goes back to choosing; otherwise **See all ideas**. While nothing is held, being ordered or on its way, **Skip <name>'s <occasion>** (red underlined text button) asks first, "Nothing will be bought for this <occasion> and we won't look for more ideas. Next year's starts as usual. You can't undo this." [Skip it] [Keep looking], then closes the round. The round screen's **Needs a fix** offers the same two (ALL-185). The money notice sits by every button that buys |
| Gone states | any | A round that's ordered, skipped or past its deadline says what happened ("Already ordered: …", "We're still confirming your order." while one may still go through, "No gift is on its way", "It's too late to send a gift in time", "This gift round was stopped", or "This occasion has passed" once the day is over) and offers nothing to buy. An open round with no ideas yet says it's looking, that none were found (after the no-ideas email). It never asks for the address before ideas (T115). "Choose by" is the day before ship-by, as in the emails. A replaced idea says so |

**Heads-up, reminder and final-notice emails** list each idea as a row (title, total, arrive-by date, reason) with its own **Buy this** link to the confirm page; the one button opens the round screen ("Pick several or none of these"). The text version carries the same links. The needs-attention email's button reads **Review the gift** and opens that gift's fix page; the several-failures summary links each gift to its own fix page, and its button, **See Mom's gift**, opens the round. The ordered email's button does too, as does the skipped email's when other gifts are on their way; the other skipped emails open the person's page, since the round page would only repeat them.

**Signed out or wrong account:** sign in and come back to the same page; another account sees "This gift belongs to another account" and nothing of the round.

## Mock-ups

**What's built, as it looks today:** the [screens and emails page](https://claude.ai/artifact/9mrDvFAgoqxvxmzirJFCz6) has every main screen on a phone (light and dark) and on desktop, and every email, taken from the real app by `pnpm gallery`. The mock-ups below are the designs; that page is the result.

A clickable, phone-first prototype, published as a private shareable artifact page that the owner and Jim can each open on their phones and comment on. **Link:** [GiftsAF mock-ups](https://claude.ai/artifact/BvdSVB6RPatUPRbBDyPRzW) (private; shared with Jim from the page's Share menu). **Source:** [`design/mockups/ALL-41.html`](mockups/ALL-41.html); republish it to the same link after changes.

**Card payments (ALL-98):** [`mockups/ALL-98-card-payments.html`](mockups/ALL-98-card-payments.html) ([page](https://claude.ai/artifact/LTXDoMnn2g9XWWJNzupNNJ)): Buy page with the GiftsAF fee, the fee breakdown, paused, the card-needed fix page, Settings, Stripe's consent text and the card-buyer emails. Waiting for the owner's OK.

**Open concierge (ALL-193):** [`mockups/ALL-193-open-concierge.html`](mockups/ALL-193-open-concierge.html): home and tour with **Get started free**, Give and the person page with **Add a card to start getting gift ideas**, Gift ideas and Settings without a card, the remove-card confirm, and the off switch's closed card. Approved by the owner, 2026-11-29.

**Buy from a list (ALL-196):** [`mockups/ALL-196-buy-from-list.html`](mockups/ALL-196-buy-from-list.html): **Buy** beside Claim on a linked list, the Buy page with its **For** occasion row, the refusals (over budget, price rose, store, no occasion, needs a fix, busy, already on its way, no address), an unlinked list, after buying, and the unchanged "ordered" email. Waiting for the owner's OK. Its "no address" refusal and Ships to select are superseded by ALL-215 (below).

**Buy everywhere (ALL-207):** one rule for every gift GiftsAF can buy: if a card buyer can see a specific gift, they can buy it there. Every Buy opens the same Buy page (`app/_buy/`), and nothing is looked up until it's tapped. Buy now shows on:

- **A shared list:** each gift's row, and the "Going to buy it?" box (tap a gift's photo or name), where **Buy** sits above the store link.
- **A shared list not linked to one of your people:** Buy says "Add Jennifer to your people to buy this." with the same add or link card as above the list. Once linked, Buy buys.
- **The round screen's "From their list"** and **Gift ideas' list gifts** (see the tables above).
- **AI ideas on Gift ideas** and **Saved gifts** with a link: the direct buy, behind its own switch `direct_buy_enabled` (0 on production until the owner's own live buy).

**"Ordered"** replaces Buy wherever the gift's product is already on one of the buyer's orders for this person that hasn't arrived: "Claimed by you · Ordered" on a list, "Ordered" on an AI idea or saved gift. It's the same rule the Buy page refuses "You've already bought this." by, so the screen and the refusal never disagree.

Never on your own list, and never for a guest or a buyer without a saved card. A gift with no store link gets no Buy (there's nothing to order). How it works: [`technical-design.md` §6.5b](technical-design.md). Plan: [`plans/ALL-207-buy-everywhere.md`](plans/ALL-207-buy-everywhere.md).

**The Buy page's Ships to (ALL-215):** the same row and dialog as the round's confirm page, for every buyer; no dropdown. Mock-up: [`mockups/all-215-buy-sheet-address.html`](mockups/all-215-buy-sheet-address.html) (approved by the owner, 2026-12-04).

- **The row** defaults to the person. Filled, it reads "<Name> · <City>, <ST>" or "You · <City>, <ST>". With no address for the person it reads **Add <Name>'s address**, with the to-do look and a chevron, even when the buyer has one in Settings.
- **Tapping it, or Buy now** while it needs an address, opens **Where should it go?** with two choices, <Name>'s address and My address (no Another address). A choice with no address shows its form, the note "<Name> doesn't have an address yet. Add it once and we'll remember it." (or "You don't have…"), and "We'll save this as <Name>'s address when you buy" (or "…as your address in Settings…"); then **Ship here**. A choice with an address shows it ("Shared through their list · <City>, <ST>" for a shared one, never its form); **Done** closes.
- **After Ship here or a switch,** the Total, tax and "never more than" update for that address, and Buy now waits until they have.
- **Nothing leaves the page:** the gift note, the occasion and the typed address stay through every refusal. The old "Add <Name>'s address to buy this." link away is gone.

**Zinc connection (ALL-32):** [`mockups/ALL-32-settings.html`](mockups/ALL-32-settings.html) (Settings, four states), [`mockups/ALL-32-emails.html`](mockups/ALL-32-emails.html) and [`mockups/ALL-32-emails-2.html`](mockups/ALL-32-emails-2.html) (hold, ordered and skipped emails).

**Reviewing:** the owner and Jim share one claude.ai login, so the built-in comments can't tell them apart. The page therefore has its own feedback: on each screen, a comment box with a name picker (Aaron or Jim), and a per-person **"I approve this screen"** button. Comments and approvals are stored in the artifact's shared database, so both people see each other's, and Claude can read them to make changes. Sign-off is complete when both have approved every screen.

| Screen | Shows | PRD |
|---|---|---|
| Give (mock-up "home") | The people you buy for, each with their next occasion and status. Someone who keeps their own list (Mom) is marked "Her own list" and is the ideal case; someone without one (Dad) is marked "we suggest ideas". An empty state for a new user | P-1, P-3, decision 37 |
| Person profile | What the app knows about them (facts, sizes, likes), with edit and delete, one readiness line, whether they keep a list, and rows for About, occasions and gifts (ALL-127, see A person's page above), including a **Budget** row (T71) showing the base and any occasion amounts, which opens the Budget screen: "Any occasion", an optional amount per switched-on occasion ("Uses $75" when empty) and one Save (ALL-120) | C-6, C-7, decision 36, T73 |
| "Here's what I learned" | The facts pulled from a capture, each to keep or drop | C-3 |
| Pick from their list (Mom) | Gifts from the person's own list, with when each was added and arrive-by date; one already claimed by someone else; pick one or several. **Your budget** is a separate, optional field: only when it's filled in do over-budget labels and the confirm step appear | A-1, B-4, decisions 36, 37 |
| Suggested ideas (Dad) | Generated ideas with the reason each fits, the same optional budget, and "None of these" with a reason | A-1, B-4, G-3, decision 36 |
| Where it goes | Ship to the recipient, to you (your saved address), or to another address. For someone with a list, their shared address is one tap (city shown); for someone without one, you type theirs in the dialog when you buy and it's saved on them once the purchase is accepted (T115) | P-5, A-3, decision 38 |
| Price went up **[Claude's call]** | Re-approve at the new total, or pick the next-best idea (D29); built as the fix page (see Approval screens, ALL-29) | A-4 |
| Gift list | The list app in the new look: add by link or by hand, saved as you go with Undo on remove (ALL-127), share | Existing (GiftsAF) |
| Shared list and claim | A friend opening a share link and claiming a gift; a claim that lost the race. The list's owner never sees claims | Existing (GiftsAF), decision 39 |
| Sign-in | Google sign-in (email and password stays for existing list users) | ALL-20 |
| Extension popup | "Capture for…" with a person picker | C-1 |
| Extension popup: Add to my list | Product card on top (name, price, photo with ‹ ›, recent people as buttons), "or save it for someone" below; the added, already-there, likely-duplicate and full states; one success banner after any save. [Approved mock-ups](https://claude.ai/artifact/YU7tRxcSdDyP8GRCs1SjkP) (owner, 2026-11-20, ALL-78) | C-1, T77 |
| Heads-up email | Two kinds. **Reminder:** the options as small read-only rows and "Choose a gift"; nothing is bought until you choose. **Auto-buy on** (opt-in, A-7): says which gift will be bought and on what date, marks it, and offers "Review or change" and how to skip. The "Buy this" and button links are plain app URLs for the signed-in owner (T80, see Approval screens); other buttons are signed one-time links (design §6.4) | N-1, A-7, decision 40 |
| Computer width | Give and the gift list only | — |

**What we know** (`/people/[id]/know`, ALL-26, D51, ALL-127, ALL-186) is its own screen, opened from the person's What we know row. Top to bottom:
- **Add something:** a text box, a **Kind** picker over the fact kinds (starts on Interests) and **Add**. The box's example follows the kind, so it never suggests mixing kinds: "Loves pottery, cold brew…" for Interests, "Size M tops, shoe size 9…" for Sizes, "Anything with glitter, more mugs…" for Avoid, and so on (never a health or diet example, which would be refused). The fact is saved on, confirmed and marked "You told us"; it counts as new, so a round waiting after a search that found nothing tries again (T68). "Added" shows under it and the box empties. Empty words say "Type something first."; the same fact again says "That's already on their profile." and keeps the words; one that was turned off comes back on instead, and one that's a ✨ suggestion is confirmed, as "Looks right" does. Typed text follows the same sensitive-topics rule as edits (C-8).
- **Answer more questions** ("Answer a few questions" while nothing is known), whenever any starter question is open.
- **The list:** one list of facts by category, each with its source and ✨ on unconfirmed AI suggestions. With nothing yet, it says "Nothing yet. Add something above, or capture a page about Mom with the extension". Turned off facts and unread captures ("Read them now") sit under it, as before.

Tapping a fact opens it in place, and it saves as you go (T71), with no Save button:
- **Fact** (the words) saves when you leave the field or press Enter, or when the fact is closed with **Done**; **Kind** saves when picked. Each save carries both, so a words save never puts back the old kind. Empty words show "Type something first." and save nothing; a failed save keeps what was typed and shows why under the fields.
- **Use for gift ideas** is a switch that saves when flipped. Off moves the fact to "Turned off", where it keeps its text so the AI won't suggest it again; it stays open where it was until Done, so it can be flipped back.
- **Looks right** shows only on an unconfirmed ✨ suggestion: it confirms the fact as it is, and the ✨ goes. Changing a fact's words or kind also confirms it, as before; saving with no change sends nothing.
- **Delete** still asks first.
- An open fact stays where it was opened until Done, even when a new kind belongs in another group, so "Saved" doesn't jump away. The fields stay off until the page's JavaScript has loaded (ALL-110).

With no starter questions left, the readiness banner's next step is "Add something about Mom, or capture a page about them", linking to What we know, and the questions screen's "No questions right now" offers **Add something** too, so the "Tell us more" email never ends at a dead end.

Not mocked up now: the reaction prompt (ALL-34) and other later screens. They reuse these patterns and get mock-ups in their own tickets if needed **[Claude's call]**.

**Sign-off** (ticket "done when"):

| Who | Signed off |
|---|---|
| Owner and Jim | ☑ 2026-10-28, in a Claude Code session ("no comments at this time"). The page's per-screen approve buttons weren't used. |

Each screen ticket links to the screens it builds. To open one screen directly, add `#<screen>` to the link:

| Ticket | Screens |
|---|---|
| ALL-20 app shell, sign-in, list restyle | `signin`, `home`, `home-wide`, `list`, `list-wide`, `shared` |
| ALL-21 people, occasions, budgets | `home`, `person` |
| ALL-22 Chrome extension | `extension` |
| ALL-23 notifications | `email` |
| ALL-25 capture extraction | `learned` |
| ALL-26 profile, readiness | `person` |
| ALL-29 approval | `approval`, `ideas` |
| ALL-30 purchase and shipping | `ship-to`, `needs-attention` |
| ALL-33 failure and replacement | `needs-attention` |

## Order tracking (ALL-33)

**Mock-ups:** [tracking screens and emails](https://claude.ai/artifact/64XUHT7xfzaibNtWtWpSXx). What's built is on the [screens and emails page](https://claude.ai/artifact/9mrDvFAgoqxvxmzirJFCz6).

**Round screen, "Your gifts":** each bought gift has one status line.
- **Held:** the same words as in Gifts in progress, with the way to act: **Add address**, **Change address** (the store refused it) or **Open the address**, **Finish setup** (Paying for gifts) or **Top up your Zinc balance**. "Waiting to order" needs nothing. One refused for an address that isn't the person's can only be cancelled, from its email, and says so on its own row; the round's other held gifts say "Waiting to order".
- **Ordered:** "Ordered · usually arrives by <date>" (the store's own range), or just "Ordered".
- **Shipped:** "Shipped · due <date>" ("was due" once it has passed, and no late chip) with a "Track it" link to the carrier's page (none for Amazon), and an **Mark as arrived** button.
- **May be late:** a chip above the line, "May arrive <date> · n days late".
- **Delivered:** "Delivered". Switching `order_tracking_enabled` off hides the button.
- **Store cancelled:** an amber chip, "The store cancelled it · $<Zinc's refund amount> back in Zinc", or "the money is back in Zinc" when Zinc didn't say how much.

The Ideas list below drops the gifts shown under "Your gifts", so nothing is listed twice; the other ideas stay as history (owner, 2026-11-23).

**Five emails** (tone as in Tone in emails: apologise first, then explain every real option):

| Email | When | Says |
|---|---|---|
| Gift may be late | Daily run, one late gift | Sorry, the date, it can't be cancelled, your options (keep it, buy locally and return this one), and **It already arrived** |
| Back on time | Daily run, a gift told late is on time again | Good news, nothing to do |
| Store cancelled, too late | Daily run, a store cancel on or after the ship-by date | Sorry, the wallet is refunded, too late to ship another in time, what you can do |
| Updates on n of your gifts | Daily run, more than one item for a buyer | The same news as one list, bad news first |
| Your gifts arrived | The last gift of an occasion arrives | One short email naming every gift |

A store cancel before the ship-by date uses the existing failed-gift email and fix page.

## How a gift went (ALL-34)

| Screen | Where | What it shows |
|---|---|---|
| How did they like it? | `/rounds/<id>/reaction`, from the email's answers, the round screen's "How did it go?" and Past gifts | One card per delivered gift: photo, title, four answers (two to a row on a phone, four on a computer), an optional note and its own Save. An email's answer opens chosen but says "Not saved yet." After saving: "Saved. Thanks for telling us.", and it can be changed. Once every gift has an answer, a link back to the person |
| Past gifts | `/people/<id>/gifts`, from the person's Past gifts row | Past rounds, newest first: occasion and full date, then each gift's cost ("Cost not known yet"), what happened to it, the answer and note, and "How did it go?" or "Change". A skipped round says "No gift was bought." |

**Save is teal only on a card with an answer and something unsaved.** On every other card it's an outline button, so teal marks what's still to save.

## Moving the list app to the new look (in ALL-20)

The prototype's colours and stylesheet go; **none of its behaviour does.** When ALL-20 restyles it, all of the following must keep working, and the existing tests (`modules/lists/components/__tests__/`) must still pass:

- Adding a gift by Amazon link (with lookup status and image) or by hand, with price checking
- Removing a gift, and focus moving somewhere sensible after
- Saving, the warning on leaving, and the save error messages (since ALL-127: saving as you go, see Editing and saving > My list)
- A guest's list carried over through sign-in or sign-up (kept for 24 hours)
- Sharing a list link: Share opens a menu (a bottom sheet on phones, a box on computers) of rows with each brand's mark and name: Instagram Story (only where image files can be shared: sends the list card as a picture, copies the link first and says "Link copied. In Instagram, add a Link sticker and paste it."; if the picture isn't ready or the sheet fails, opens the share sheet), Messages (phones only), WhatsApp, Facebook, X, Copy link ("Copied!", with a copy-by-hand fallback when the clipboard is blocked) and More… (the browser's share sheet, where there is one; copies the link if it fails)
- The shared list page: a signed-out friend can view and claim; the owner sees "this is your list" and can't claim; a second claim on the same gift is refused
- Dark mode, keyboard focus, and screen-reader announcements

`gifts.css` was retired in ALL-20: every list screen moved to Tailwind classes at once, since the restyle touched them all. Each feature above has a test (`modules/lists/components/__tests__/`, and the owner-claims rule in `supabase/tests/lists.test.sql`).

## Home page (ALL-46)

The public front door at `giftsaf.com` for signed-out visitors, plus the guided tour at `/tour`. Direction **B, bold and cheeky** (chosen 2026-11-01): big type, a tilted yellow "sticker", plain talk aimed at a forgetful 24-year-old. It follows the browser's light or dark setting like the app; the mock-up shows dark. Spec, copy and layout: [`plans/ALL-46-home-page.md`](plans/ALL-46-home-page.md); mock-ups: [`mockups/ALL-46-home.html`](mockups/ALL-46-home.html).

- **Honest, not shouty, about alpha:** an ALPHA tag by the name and a status chip on each feature (Works now or Later; the gift agent moved to Works now when it opened, owner 2026-12-04), plus the page copy. The yellow "Early alpha. Lots is broken." strip that used to top every home, tour and request-access page was removed on 2026-11-01 (ALL-50, T36): the owner doesn't want the top of the page to give an early-alpha impression. The mock-up still shows it.
- **One new token pair:** `--sticker` / `--sticker-foreground` (`#facc15` on `#18181b`, the same in both themes) for the sticker and the logo's tag (ALL-48). Contrast is checked in `test/tokens.test.ts`.
- **Phone first, good on a computer:** one column on phones; from 768 px the hero gets its Gift lists card beside it, and features and steps sit three across.
- **How it works** (ALL-56): the concierge loop in four steps: tell us who you buy for, it learns them, it tells you when, you tap yes (it's ordered and delivered). Its Take the tour button is the way into the concierge tour (`/tour`), and the only one on the page (owner, 2026-12-04). The old concierge story section ("It gets to know your people", labelled Being built) left the page with the ALL-209 follow-up: the real screens above now show it.
- **Feedback opens over the page** (ALL-53, T37, T96; the concierge request did too until ALL-193 removed it), not as a separate page or an email link: the owner felt a separate page read like an early-2000s "email me" form. On phones it's a sheet that slides up from the bottom; from 640 px it's a box in the middle, with the page dimmed and blurred behind. Esc, ✕ or a tap outside closes it. Feedback is a "Tell us the sad story" box (a message, plus an optional email for a reply) that emails the owner, shows a thank-you and closes itself after 4 s. The overlay is `components/ui/dialog.tsx`, for any future layer like this. Feedback is also its own page, `/feedback`, where anyone can ask to be erased. The footer links to it, Privacy and Terms. `/request-access` now redirects: signed in to Give, signed out to sign-up and then Give. Sketch: [`mockups/ALL-53-overlays.html`](mockups/ALL-53-overlays.html).
- **The message leads, real screens prove it (ALL-209, owner 2026-12-04):** the top of the page is one hero, "An AI that shops for your people. Only with your yes.", with a yellow "Your gift agent" sticker, one button (Get started free) and the Sign in link; Take the tour left the hero to save room (owner, 2026-12-04). Beside it (under the buttons on a phone) a Gift lists card shows a slice of a real shared list with "Want gifts instead? Make your list." and Start your free list, so someone who came for a list sees they're in the right place (first screen C, owner 2026-12-04). Then "Get gifts. Give gifts." (it was "See it at work." until 2026-12-06), its heading centred, with "One app, two parts: a free **gift list** for the gifts you want, and a **gift concierge** for the gifts you give. Real screens from our own account." under it: the 45-second launch video (its poster until tapped, `preload="none"`, so it costs nothing until played; since 2026-12-06 the holiday cut, with "Jingle Bells" playing and its CC BY 3.0 credit line under the caption) with the four promise cards beside it, two by two and always at full length: It does the work, Safe by design, Real costs only, Honest, always (planning/strategy.md > The message, planning decision 71; layout 2, owner 2026-12-04, so the page reads balanced). On a phone: the video, then the promises. Then seven real screens from the owner's account in one pinned phone, each with a short caption. They run **Get, then Give** (owner, 2026-12-06): first the owner's own list ("Your list, from any store"), then the six concierge screens; a chapter label above the phone swaps between a yellow Get chip with "Gift list" and a teal Give chip with "Gift concierge", and each caption's count reads "Gift list" or "Gift concierge · n of 6". "What we know" says it fills itself in ("It learns as you go. Snap a page or email a note, and add anything yourself."), shown with Jenn's Interests page, where each fact says where it came from (owner, 2026-12-04). The cost screen's caption names the pictured payment's fee and today's GiftsAF fee on that gift ("It was $2.69 then; today it's …", owner 2026-12-04), split like the app's (i) sheet (ordering, AI suggestions, hosting, card fee), worked out live from the settings (`lib/fee-example.ts`), so it never goes stale. Hosting is always the app's infrastructure, never "the website". On a phone they swipe sideways one at a time; from 768 px they sit three across. The light or dark picture follows the page's theme, and a missing picture shows a plain card. The old concierge hero ("Gifting, handled AF.") left the page, and so did the list pitch ("Your wish list, one text away.") and the concierge story, which repeated the top half (owner, 2026-12-04). After the screens comes the **wrapped-present finale** (owner, 2026-12-06, `components/home/finale.tsx`), which replaced the pricing section (the cost detail lives in the FAQ): teal wrapping paper (a darker teal in dark mode) with a faint dot pattern, a yellow ribbon and bow (near the right edge on a phone, centred from md), and a card tucked in it with a small gift on its top edge, "Gifting, handled AF." with "AF." on a tilted yellow sticker, the lede, Get (Gift list) and Give (Gift concierge) rows, Get started free, and "Wrapped with care by James & Aaron Allen" linked to their LinkedIn. As the button comes into view it rumbles and the bow bounces; a beat later the ribbon's gift and the card's gift both open and confetti spills from the card's gift down the screen. Scrolling back above closes them to replay; with reduced motion the lids just show open. Mock-up: [`mockups/home-finale-c-live.html`](mockups/home-finale-c-live.html). Then What works today, reviews, How it works and feedback. Page and share descriptions say "ordered and delivered", never "ship it". Refreshing the pictures: `design/operations.md` > Refreshing the home page screens. Final mock-up: [`mockups/ALL-209-final.html`](mockups/ALL-209-final.html) (the A/B/C options: [`mockups/ALL-209-home-screens.html`](mockups/ALL-209-home-screens.html)).
- **Builders and contact (ALL-209):** wherever the builders are named it's "James Allen & Aaron Allen", James first, both bold (owner, 2026-12-04), each linked to their LinkedIn (`BUILDERS` in `lib/brand.ts`). The footer gives hello@giftsaf.com (say hi, press, partnerships) and support@giftsaf.com (help with an account, order or charge), plus Feedback, Terms and Privacy.
- **Terms and Privacy where someone commits (ALL-209):** one quiet line, "By continuing / buying / adding a card you agree to our Terms and Privacy Policy" (`components/legal-line.tsx`), on sign-in and sign-up, under Buy now on the buy page, and under Add a card in Settings > Paying for gifts. Every customer email ends with support@ and Terms and Privacy links (`lib/email-layout.ts`); emails to us (feedback, the health email) don't (T114).
- **Anyone can start a list, and the concierge** (ALL-179, T96, ALL-193): the list half's main button is "Start your list, free", which goes to sign-up; the concierge half's is **Get started free**, to sign-up then Give, with "Free to set up. Add a card when you want gift ideas. Nothing is bought without your yes." (**Start a list free** while `concierge_open` is 0); the bar says "Sign in". The hero no longer says "Where we're heading:". The tour's last step says **Get started free** too.
- **Pricing** (ALL-193, `components/home/pricing.tsx`), on the tour's last screen (it left the home page for the finale, owner 2026-12-06): "You pay the gift, plus what it costs us. That's it." and the long fee wording from the ALL-193 plan (Q18). No copy calls the fee lines exact.
- **Terms** (`/terms`, ALL-193): one plain page in the privacy page's style, written for a person (what GiftsAF does, accounts, lists and claims, buying, the fee, cancels and returns, deliveries, acceptable use, privacy, liability, changes, contact). Linked from the footer, sign-up, the privacy page and Stripe's card page.

**Sign-up page:** under Continue with Google a quiet 13 px line says where the Google name shows, and under Name a hint says the same for a typed one. Privacy is linked below the form.

**Shared list, signed out** (ALL-179): the list leads. The title, summary and claim sentence come first, then a compact card above the gifts: "Keep Sam's list, and make your own. Free." (no name: "Keep this list, and make your own. Free."), then "Add Sam to your people", which leads to sign-up, with "Sign in" under it; both come back to that list. Signed in, the card stays above the heading, unchanged. A claim with no name says "Someone"; a list with none is headed "Their list". Neither shows an email.

## Logo (ALL-48)

**The logo is "Gifts" in heavy type, then "AF" on a tilted yellow gift tag whose hole is a heart.** The owner picked it (direction C1) on 2026-11-01 from browser mock-ups: [`mockups/ALL-48-logo.html`](mockups/ALL-48-logo.html). The "AF" is a double meaning: "as f\*\*\*", and the family's "Allens Forever", which is what the small heart is for. The tag reads like the home page's sticker, aimed at people in their mid-twenties.

- **Colours:** the `--sticker` yellow and near-black, the same in light and dark. No new tokens.
- **Where it shows:** the app top bar, the home page and tour bar, the sign-in frame, and the browser-tab, Apple and install icons. The icons are the tag on a near-black square. At tab size the heart is dropped so "AF" stays readable.
- **One source:** the shapes live in `apps/web/lib/logo-art.ts`, which the wordmark (`components/logo.tsx`) and the generated icons (`lib/app-icon.tsx`) both use. "AF" is drawn as shapes, not text, so the icons don't depend on fonts.
- **Christmas hat:** a Santa hat on the tag's corner, plus holly on the larger icons, while today (US Eastern) is inside `HOLIDAY_LOGO_DATES` (`11-01..12-26` to start). It's an add-on layer: outside the window, or with the variable unset, the plain logo shows. It switches on and off within the hour, with no deploy. Changing the dates means editing the variable in Vercel. See T35.
- **Link previews (ALL-55):** `app/opengraph-image.tsx` draws a 1200×630 share image (logo, "Gifting, handled AF.", the pitch, the domain) in Geist, a free font kept in `apps/web/assets/fonts/` because a generated image can't use the device font. It wears the hat in season too. The root layout sets the Open Graph and Twitter tags, with absolute URLs on giftsaf.com (`lib/site-url.ts`). The image path is public, so signed-out crawlers like LinkedIn's can load it. After changing it, refresh LinkedIn with its Post Inspector. A shared list has its own card (ALL-123, `app/share/[token]/opengraph-image.tsx`): "Sam Lee’s wish list", the wish count and the big yellow tag, with the hat in season. A long name gets smaller type and is cut at 32 characters; an empty list says "No wishes yet".
- **Always in the same spot (ALL-54):** every top bar uses one row (`components/top-bar-row.tsx`), and the page always reserves the scrollbar's width, so the logo never moves between pages.
- **Not done:** seasonal versions beyond Christmas.
