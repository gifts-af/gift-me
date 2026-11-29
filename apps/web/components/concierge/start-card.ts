"use client";

import { useState, useTransition } from "react";

// Leaving for Stripe's card page from any button that adds or changes a card: the gift, fix and
// Settings screens (app/rounds/card-ui.tsx) and the Add a card prompts beside it here.

/** What leaving for Stripe's card page came to: its address, or why not. */
export type StartCardResult = { ok: true; url: string } | { ok: false; error: "off" | "limit" | "not_yours" | "session" | "unavailable" };

const START_WORDS: Record<Extract<StartCardResult, { ok: false }>["error"], string> = {
  off: "Buying is paused right now, so you can't add a card.",
  // Past the day's visits to the card page (card_sessions_per_day), a guard against card testing.
  limit: "Try again tomorrow.",
  not_yours: "That didn't go through. Reload and try again.",
  session: "Your session ended. Sign in again.",
  unavailable: "We couldn't open the card page. Try again in a minute.",
};

/** Leaves for Stripe's page through `start`, so a button can say what went wrong instead. */
export function useStartCard(start: () => Promise<StartCardResult>) {
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  function go() {
    setError(null);
    startTransition(async () => {
      let r: StartCardResult;
      try {
        r = await start();
      } catch {
        r = { ok: false, error: "unavailable" };
      }
      if (r.ok) window.location.assign(r.url);
      else setError(START_WORDS[r.error]);
    });
  }
  return { error, pending, go };
}
