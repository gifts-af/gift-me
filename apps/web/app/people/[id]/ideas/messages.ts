// What the Gift ideas screen says when a run brings back no ideas (ALL-27). Shared by
// suggestIdeasAction, which picks one, and the screen, which adds the link to What we know to NO_FACTS.

export const NO_FACTS = "Tell us a bit about them first.";

export const IDEA_MESSAGES = {
  none: "We couldn't find anything suitable this time.",
  busy: "Already looking. This can take a minute or two.",
  off: "Suggestions are switched off right now.",
  failed: "Couldn't get ideas. Try again.",
  notFound: "This person is no longer on your list.",
} as const;

/** One account's on-demand runs for the day used up; `n` is idea_ondemand_runs_per_day (T23). */
export function ondemandLimitMessage(n: number): string {
  return `You've asked for ideas ${n} times today. Try again tomorrow.`;
}

/** Everyone's on-demand runs for the day used up (idea_ondemand_runs_per_day_total). */
export const ONDEMAND_TOTAL_LIMIT = "We've hit today's limit for new ideas. Try again tomorrow.";
