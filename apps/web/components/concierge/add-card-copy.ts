import type { OccasionKind } from "@gifts-af/core";
import { OCCASION_NAMES } from "@/lib/occasion-format";

// The words on the Add a card prompts (mock-ups design/mockups/ALL-193-open-concierge.html 2a, 3a
// and 3c; wording design/mockups/card-prompt-why.html A, owner-approved 2026-12-08: a card instead
// of a subscription, because ideas cost real money). Plain functions, so server pages can build them too.

export type AddCardCopy = { heading: string; text: string };

export function giveCardCopy(): AddCardCopy {
  return {
    heading: "Add a card to start getting gift ideas",
    text: "No subscription. You're only charged when you approve a gift to buy. Finding ideas costs us real money, so a card tells us you're likely to buy one.",
  };
}

/** Birthdays and anniversaries are "their birthday"; holidays go by name. */
function beforeWhat(occasion: OccasionKind | null): string {
  if (occasion === null) return "their occasions";
  if (occasion === "birthday" || occasion === "anniversary") return `their ${occasion}`;
  return OCCASION_NAMES[occasion];
}

export function personCardCopy(name: string, nextOccasion: OccasionKind | null): AddCardCopy {
  return {
    heading: `Add a card to start gift ideas for ${name}`,
    text: `No subscription. You'll get ideas before ${beforeWhat(nextOccasion)}, and you're only charged for a gift you approve. Ideas cost us real money, so a card tells us you might buy one.`,
  };
}

export function ideasCardCopy(): AddCardCopy {
  return { heading: "Add a card to get gift ideas", text: "No subscription. You're only charged for a gift you approve. Ideas cost us real money, so a card tells us you might buy one. Then ask for ideas here any time." };
}
