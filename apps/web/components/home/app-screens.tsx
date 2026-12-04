"use client";

import Image from "next/image";
import { useState, type ReactNode } from "react";
import type { FeeExample } from "@/lib/fee-example";

// Real screens from the owner's own account, the proof under the message
// (planning decision 71). `pnpm home:shots` captures them again; see
// design/operations.md > Refreshing the home page screens. Each has a light
// and a dark picture, shown with the page's theme.
export const SCREENS = [
  { file: "s1-give", title: "It remembers your people", text: "Every birthday and holiday, and who keeps their own list.", tag: "It does the work" },
  { file: "s2-person", title: "Everything about one person", text: "Their list, their dates, and every gift: delivered, ordered, or still to choose.", tag: "It does the work" },
  // The picture is one kind's page, showing where each fact came from. Only sources it really has:
  // guided questions, reactions, skipped ideas, captures (the extension, or an emailed note) and your own notes.
  {
    file: "s3-know",
    title: "It fills this in for you",
    text: "It learns as you go. Snap a page or email a note, and add anything yourself.",
    tag: "It does the work",
  },
  { file: "s4-list", title: "Their list, with photos", text: "Claim a gift so nobody doubles up, or buy it right here.", tag: "Free for everyone" },
  { file: "s5-costs", title: "Every cost, line by line", text: "Price, shipping, tax and the GiftsAF fee, each on its own line.", tag: "Real costs only" },
  { file: "s6-progress", title: "Always know where it is", text: "Ideas ready, ordered, delivered. You hear at every step.", tag: "Honest, always" },
] as const;

// The captures are 390 x 844 phone screens at twice the pixels.
const WIDTH = 780;
const HEIGHT = 1688;

const dollars = (c: number) => `$${(c / 100).toFixed(2)}`;

// The fee the pictured payment shows (`thenCents`) next to today's on the same gift, worked out
// from the settings (lib/fee-example.ts), so the two never look like a mismatch (owner).
type CostCaption = FeeExample & { thenCents: number };
function feeLine(f: CostCaption): string {
  return `It was ${dollars(f.thenCents)} then; today it's ${dollars(f.totalCents)}: ${dollars(f.orderingCents)} ordering, ${dollars(f.aiCents)} AI suggestions, ${dollars(f.hostingCents)} hosting, ${dollars(f.cardCents)} card fee.`;
}

function Screen({ s, extra }: { s: (typeof SCREENS)[number]; extra?: string }) {
  // A picture that fails to load leaves a plain card with the caption's title, never a broken image.
  const [missing, setMissing] = useState(false);
  const pic = (theme: "light" | "dark", className: string) => (
    <Image
      src={`/home/screens/${s.file}-${theme}.webp`}
      alt={`${s.title}: the GiftsAF app on a phone`}
      width={WIDTH}
      height={HEIGHT}
      loading="lazy"
      // Already sized WebP; skipping the image optimizer saves its quota and work.
      unoptimized
      sizes="(min-width: 768px) 290px, 78vw"
      className={`h-full w-full object-cover object-top ${className}`}
      onError={() => setMissing(true)}
    />
  );
  return (
    <figure className="m-0 flex-[0_0_78%] snap-center md:flex-auto">
      <div className="mx-auto aspect-[390/844] max-w-[290px] overflow-hidden rounded-[34px] border-8 border-zinc-900 bg-background shadow-xl dark:border-zinc-700">
        {missing ? (
          <div data-testid="screen-fallback" className="grid h-full place-items-center bg-muted p-6 text-center text-[15px] text-muted-foreground">
            {s.title}
          </div>
        ) : (
          <>
            {pic("light", "dark:hidden")}
            {pic("dark", "hidden dark:block")}
          </>
        )}
      </div>
      <figcaption className="mx-auto mt-3.5 max-w-[290px]">
        <b className="block text-[18px] font-extrabold">{s.title}</b>
        <span className="text-[15px] text-muted-foreground">
          {s.text}
          {extra && ` ${extra}`}
        </span>
        <br />
        <span className="mt-1.5 inline-block rounded-full bg-accent px-2 py-px text-[11px] font-extrabold text-accent-foreground">{s.tag}</span>
      </figcaption>
    </figure>
  );
}

// The 45-second launch video, re-encoded to 720 x 900 with no sound (it has
// none to lose) so it's small enough for public/. It loads nothing until someone
// taps play, so the home page costs no more for everyone else.
function DemoVideo() {
  return (
    <div className="flex flex-col gap-3 text-center">
      <video
        controls
        muted
        playsInline
        preload="none"
        poster="/home/demo-poster.webp"
        aria-label="GiftsAF in 45 seconds"
        className="mx-auto aspect-[1080/1350] w-full max-w-[380px] rounded-[18px] border bg-black"
      >
        <source src="/home/demo.mp4" type="video/mp4" />
      </video>
      <div>
        <b className="block text-[18px] font-extrabold">GiftsAF in 45 seconds</b>
        <span className="text-[15px] text-muted-foreground">A short walk through the real app. Tap to play; it starts muted.</span>
      </div>
    </div>
  );
}

// `promises` sit beside the video, so it never stands alone on one side (owner, layout 2).
// `fee` is today's fee on the cost screen's gift; null leaves that line out.
export function AppScreens({ fee = null, promises }: { fee?: CostCaption | null; promises?: ReactNode }) {
  return (
    <section aria-labelledby="app-screens-heading" className="border-y">
      <div className="mx-auto w-full max-w-5xl px-4 py-10 md:px-8 md:py-14">
        <p className="mb-1.5 text-center text-[12px] font-extrabold uppercase tracking-wider text-primary">The real app, not a drawing</p>
        <h2 id="app-screens-heading" className="mb-2 text-center text-[28px] font-black leading-[1.1] tracking-tight md:text-[40px]">
          See it at work.
        </h2>
        <p className="mb-6 text-center text-[16px] text-muted-foreground">These are screens from our own account, the way they look today.</p>
        {/* Side by side only from lg: at tablet width the promises would be squeezed. */}
        <div className="mb-10 grid gap-6 lg:grid-cols-[380px_1fr] lg:items-center lg:gap-7">
          <DemoVideo />
          {promises}
        </div>
        {/* One at a time on a phone, swiped sideways; three across from md. */}
        <div
          role="group"
          aria-label="App screens"
          // Focusable, so a keyboard can scroll the row sideways on a phone.
          tabIndex={0}
          className="-mx-4 flex snap-x focus-visible:outline-2 focus-visible:outline-ring snap-mandatory gap-4 overflow-x-auto px-4 pb-2 md:mx-0 md:grid md:grid-cols-3 md:gap-x-7 md:gap-y-9 md:overflow-visible md:px-0">
          {SCREENS.map((s) => (
            <Screen key={s.file} s={s} extra={s.file === "s5-costs" && fee ? feeLine(fee) : undefined} />
          ))}
        </div>
      </div>
    </section>
  );
}
