import { centsLabel, dollarsLabel, topUpFeeLabel } from "@gifts-af/core";
import { BUILDERS, HELLO_EMAIL, SUPPORT_EMAIL } from "@/lib/brand";
import type { FeeExample } from "@/lib/fee-example";

// The home page's questions and answers: one source for the FAQ section, its FAQPage
// structured data and /llms.txt, so the three can't disagree. Each audience's own words sit
// in a different answer (the industry's, gift shoppers', and the free list's).

/** A list item; `lead` is its bold lead-in. */
export type FaqItem = { lead?: string; text: string };
export type FaqBlock = { kind: "p"; text: string } | { kind: "ul"; items: FaqItem[] };
export type Faq = { question: string; answer: FaqBlock[] };

/** Today's fee on the home page's example gift, or null when the settings can't be read. */
export type FaqFee = { goodsCents: number; fee: FeeExample } | null;

const p = (text: string): FaqBlock => ({ kind: "p", text });

function costAnswer(live: FaqFee): FaqBlock[] {
  // The numbers come from app_settings through lib/fee-example.ts (T23). Without them the
  // words stay and the figures go, never a guess.
  const part = (label: string, value: string) => (live ? `${label}: ${value}` : label);
  const f = live?.fee;
  return [
    p(
      "Nothing until it buys a gift: no subscription and no markup, and your list stays free either way. For each gift it buys, you pay the store price, shipping and tax, plus a small fee that passes our real costs straight through:",
    ),
    {
      kind: "ul",
      items: [
        { text: part("the store order", f ? centsLabel(f.orderingCents) : "") },
        { text: part("the AI that finds ideas", f ? centsLabel(f.aiCents) : "") },
        { text: part("running the app", f ? centsLabel(f.hostingCents) : "") },
        { text: part("the card company's cut", f ? topUpFeeLabel(f.cardBps, f.cardFixedCents) : "") },
      ],
    },
    p(
      live
        ? `On a ${dollarsLabel(live.goodsCents)} gift the fee comes to ${centsLabel(live.fee.totalCents)}, worked out by the same pricing code as the rest of the home page. Every gift shows its own breakdown.`
        : "Every gift shows its own breakdown.",
    ),
  ];
}

export function homeFaq(live: FaqFee): Faq[] {
  const [first, second] = BUILDERS;
  return [
    {
      question: "What is GiftsAF?",
      answer: [
        p("GiftsAF does two things:"),
        {
          kind: "ul",
          items: [
            {
              lead: "A free gift list",
              text: " you share with family and friends, so everyone knows what you'd like and nobody doubles up. No card needed.",
            },
            {
              lead: "A gift agent:",
              text: " an AI that remembers everyone you buy for, finds a gift that fits, and buys it once you say yes.",
            },
          ],
        },
        p(`It's made by ${first.name} and ${second.name}.`),
      ],
    },
    {
      question: "Is GiftsAF free?",
      answer: [
        p(
          "Yes. Making your gift list, sharing it, and claiming gifts from other people's lists are all free, with no card and no trial. That's the part most families use at the holidays.",
        ),
        p(
          'You only pay when the gift agent buys a gift for you, and then only that gift plus our real costs (see "What does the gift agent cost?").',
        ),
      ],
    },
    {
      question: "How does the free gift list help at the holidays?",
      answer: [
        p(
          "Make one wish list, such as your Christmas list, and share one link with family and friends. When someone claims a gift, everyone else sees it's taken, but you don't, so the surprise is kept and nobody buys the same thing twice.",
        ),
        p(
          "Add your sizes and favorites so they get it right, and keep everyone's shared gift lists in one place. It's free, with no card needed, before or after Christmas.",
        ),
      ],
    },
    {
      question: "Is GiftsAF an AI shopping agent?",
      answer: [
        p(
          "Yes. GiftsAF is an AI shopping agent for gifts, part of what's called agentic commerce or agentic shopping: an AI that researches, compares and places the order for you. GiftsAF brings it to everyday people, with one rule: it never buys without your approval.",
        ),
      ],
    },
    {
      question: "How is GiftsAF different from AI gift finder apps?",
      answer: [
        p(
          "Most AI gift finder apps suggest gift ideas and charge a subscription. GiftsAF remembers your people and their dates, suggests gifts that fit, and then actually orders and ships the one you approve. There's no subscription: you pay only for gifts it buys, plus our real costs. Your gift list is free either way.",
        ),
      ],
    },
    {
      question: "How does the gift agent work?",
      answer: [
        p(
          "Add the people you buy for and their dates, or import them from Google Contacts. Before each birthday or holiday, GiftsAF suggests gifts that fit them and your budget. Tap yes and it's ordered and shipped to them. You hear when it's ordered and when it's delivered.",
        ),
      ],
    },
    {
      question: "Does it ever buy something without asking me?",
      answer: [
        p("No. Nothing is bought without your yes. Before you approve, you see the most you'll pay, and the charge can't go over it."),
      ],
    },
    { question: "What does the gift agent cost?", answer: costAnswer(live) },
    {
      question: "Is my card safe?",
      answer: [
        p(
          "Your card is held by Stripe, the payment company, not by GiftsAF. We never see or store the full number. GiftsAF was built security-first.",
        ),
      ],
    },
    {
      question: "Which stores can it buy from?",
      answer: [
        p(
          "Amazon, Walmart, Best Buy, Etsy, many Shopify shops, and other US stores our ordering service accepts. You can also buy any gift on a shared list that has a store link.",
        ),
      ],
    },
    { question: "Where can gifts be shipped?", answer: [p("To addresses in the United States, for now.")] },
    {
      question: "Do I need to download an app?",
      answer: [
        p(
          "No. GiftsAF works in any browser, and you can add it to your phone's home screen. A Chrome extension adds a gift to your list from any store page.",
        ),
      ],
    },
    {
      question: "What if something goes wrong with an order?",
      answer: [
        p(
          "You hear about it right away, with what happens next, whether it's a price change, something out of stock or a delivery problem. Nothing happens silently.",
        ),
      ],
    },
    {
      question: "How do I get help?",
      answer: [p(`Email ${SUPPORT_EMAIL} about an account, order or charge, or ${HELLO_EMAIL} for anything else.`)],
    },
  ];
}

/** An answer as plain text, for structured data and /llms.txt. */
export function answerText(answer: FaqBlock[]): string {
  return answer
    .map((b) =>
      b.kind === "p" ? b.text : `${b.items.map((i) => `${i.lead ?? ""}${i.text}`.replace(/\.$/, "")).join("; ")}.`,
    )
    .join(" ");
}
