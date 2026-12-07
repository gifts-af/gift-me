"use client";

import { type ReactNode, useId } from "react";
import { Button } from "@/components/ui/button";

/**
 * The card every phone tip uses (the Home Screen tip on Give and My list, the
 * iPhone shortcut tip on My list), so they look the same and only the words and
 * actions differ: an icon tile, a heading that says what you get, a line on how,
 * then the actions and an outline Not now.
 */
export function TipCard({
  icon,
  heading,
  children,
  action,
  onNotNow,
}: {
  icon: ReactNode;
  heading: ReactNode;
  children: ReactNode;
  /** The main action, a small teal button or link, before Not now. */
  action?: ReactNode;
  onNotNow: () => void;
}) {
  const headingId = useId();
  return (
    <section aria-labelledby={headingId} className="flex items-start gap-3 rounded-lg border bg-card p-3 sm:max-w-md">
      <span className="grid size-10 flex-none place-items-center rounded-md bg-muted text-muted-foreground [&_svg]:size-5">
        {icon}
      </span>
      <div className="flex min-w-0 flex-1 flex-col gap-2">
        <div>
          <h2 id={headingId} className="text-[15px] font-semibold">
            {heading}
          </h2>
          <p className="mt-0.5 text-[13px] text-muted-foreground">{children}</p>
        </div>
        <div className="flex flex-wrap gap-2">
          {action}
          <Button type="button" size="sm" variant="outline" onClick={onNotNow}>
            Not now
          </Button>
        </div>
      </div>
    </section>
  );
}
