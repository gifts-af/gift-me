import type { OccasionKind } from "@gifts-af/core";
import { OCCASION_NAMES } from "@/lib/occasion-format";

// The words on the Add a card prompts (mock-ups design/mockups/ALL-193-open-concierge.html 2a, 3a
// and 3c, owner-approved). Plain functions, so server pages can build them too.

export type AddCardCopy = { heading: string; text: string };

export function giveCardCopy(): AddCardCopy {
  return {
    heading: "Add a card to start getting gift ideas",
    text: "Saving a card buys nothing. We'll find ideas for your people's upcoming occasions, and you approve every gift.",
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
    text: `Saving a card buys nothing. You'll get ideas before ${beforeWhat(nextOccasion)} and approve every gift.`,
  };
}

export function ideasCardCopy(): AddCardCopy {
  return { heading: "Add a card to get gift ideas", text: "Saving a card buys nothing. Then you can ask for ideas here any time." };
}
