"use client";

import Image from "next/image";
import Link from "next/link";
import { useState } from "react";
import { Button } from "@/components/ui/button";

// Gift lists get a place on the first screen, beside the agent message: a slice
// of a real shared list (the s4-list capture, see app-screens.tsx) and a way to
// start your own. Someone who came to make a list sees they're on the right site.
export function ListCard() {
  // A picture that fails to load leaves the card and its button, never a broken image.
  const [missing, setMissing] = useState(false);
  const pic = (theme: "light" | "dark", className: string) => (
    <Image
      src={`/home/screens/s4-list-${theme}.webp`}
      alt="A real shared gift list, with photos"
      width={780}
      height={1688}
      // Lazy: a hidden theme's picture is never downloaded, and the one on show still loads at once.
      loading="lazy"
      unoptimized
      sizes="(min-width: 768px) 320px, 90vw"
      // The capture starts with the app bar; skip to the list itself.
      className={`-mt-[68%] h-auto w-full md:-mt-[40%] ${className}`}
      onError={() => setMissing(true)}
    />
  );
  return (
    <aside
      aria-label="Gift lists"
      className="flex flex-col gap-2.5 rounded-[18px] border bg-card p-4"
    >
      <span className="text-[12px] font-extrabold uppercase tracking-wider text-primary">
        Gift lists · free
      </span>
      <h2 className="text-[19px] font-extrabold leading-tight">
        Want gifts instead? Make your list.
      </h2>
      {!missing && (
        <div className="h-[190px] overflow-hidden rounded-[22px] border-[6px] border-zinc-900 bg-background md:h-[300px] dark:border-zinc-700">
          {pic("light", "dark:hidden")}
          {pic("dark", "hidden dark:block")}
        </div>
      )}
      <Button asChild variant="outline">
        <Link href="/auth/sign-up">Start your free list</Link>
      </Button>
    </aside>
  );
}
