"use client";

import { useEffect } from "react";
import { Lock } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useStartCard, type StartCardResult } from "./start-card";
import type { AddCardCopy } from "./add-card-copy";

// The Add a card prompts on Give, a person's page and Gift ideas (mock-ups
// design/mockups/ALL-193-open-concierge.html 2a to 2d, 3a and 3c, owner-approved). A card buyer
// sees one until they save a card, which turns gift ideas and reminders on. Add a card opens
// Stripe's page and comes back to the page it was tapped on; it buys nothing and asks for no
// phone. Only shown while a card visit would be allowed (addCardState), so before the concierge
// opens the screens stay as they were.

/**
 * The prompt, or with card payments paused (connect_enabled 0, when no Add a card shows anywhere)
 * a line saying so, with no button. `start` is startCardAction bound to where it was tapped, so
 * Stripe's page comes back there.
 */
export function AddCardPrompt({ heading, text, start, paused = false }: AddCardCopy & { start: () => Promise<StartCardResult>; paused?: boolean }) {
  const { error, pending, go } = useStartCard(start);
  if (paused) {
    return (
      <div role="status" className="flex flex-col gap-0.5 rounded-xl border border-border p-3 text-[15px]">
        <b>Gift ideas are paused right now</b>
        <span>We&apos;ll email you when you can add a card. Your people and lists work as usual.</span>
      </div>
    );
  }
  return (
    <section aria-labelledby="add-card-heading" className="flex flex-col gap-2 rounded-xl border border-border p-3.5">
      <h2 id="add-card-heading" className="text-[17px] font-semibold text-balance">
        {heading}
      </h2>
      <p className="text-[15px] text-pretty text-muted-foreground">{text}</p>
      <Button type="button" className="self-start" disabled={pending} aria-busy={pending} onClick={go}>
        <Lock aria-hidden="true" />
        Add a card
      </Button>
      {error && (
        <p role="alert" className="text-[13px] text-destructive">
          {error}
        </p>
      )}
    </section>
  );
}

/**
 * Give's line after coming back from Stripe with a card saved. Shown once: it takes ?card=saved
 * off the address, so a reload or a bookmark doesn't show it again.
 */
export function CardSavedLine() {
  useEffect(() => {
    const url = new URL(window.location.href);
    if (!url.searchParams.has("card")) return;
    url.searchParams.delete("card");
    window.history.replaceState(window.history.state, "", `${url.pathname}${url.search}${url.hash}`);
  }, []);
  return (
    <div role="status" className="flex items-start gap-2.5 rounded-xl bg-accent p-3 text-[15px] text-accent-foreground">
      <span aria-hidden="true" className="flex size-[22px] flex-none items-center justify-center rounded-full bg-primary text-[13px] font-bold text-primary-foreground">
        ✓
      </span>
      <span>
        <b className="block">Card saved</b>
        We&apos;ll email you gift ideas ahead of your people&apos;s occasions. Nothing is bought until you say so.
      </span>
    </div>
  );
}
