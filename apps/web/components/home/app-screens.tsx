"use client";

import Image from "next/image";
import { useEffect, useRef, useState, type ReactNode } from "react";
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

// One screen inside the tour's phone: its light and dark picture, stacked with the
// others and cross-faded in when it's the one being read about.
function ScreenPicture({ s, on }: { s: (typeof SCREENS)[number]; on: boolean }) {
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
      sizes="(min-width: 768px) 270px, 46vw"
      className={`h-full w-full object-cover object-top ${className}`}
      onError={() => setMissing(true)}
    />
  );
  return (
    <div
      data-testid="tour-picture"
      data-active={on || undefined}
      // Only the screen being read about is announced; the captions carry the rest.
      aria-hidden={!on || undefined}
      className={`absolute inset-0 transition-[opacity,transform] duration-500 ease-out ${on ? "scale-100 opacity-100" : "scale-[1.04] opacity-0"}`}
    >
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
  );
}

const isPhone = () => window.matchMedia?.("(max-width: 767px)").matches ?? false;
const reduceMotion = () => window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false;

// The phone tour (design/mockups/home-scroll-tour.html): one pinned phone whose
// screen changes as the captions scroll past. On a phone it pins to the top and the
// captions slide up beneath it; from md it sits on the left with the captions on the
// right. The server HTML has every caption and the first screen, so nothing waits on JS.
function PhoneTour({ costLine }: { costLine?: string }) {
  const [active, setActive] = useState(0);
  // Captions dim only once the tour is running, so without JS every one reads in full.
  const [live, setLive] = useState(false);
  const captions = useRef<(HTMLDivElement | null)[]>([]);

  useEffect(() => {
    let frame = 0;
    // The caption nearest the reading line wins; on a phone that line sits below the pinned device.
    const pick = () => {
      frame = 0;
      const line = window.innerHeight * (isPhone() ? 0.72 : 0.5);
      let best = 0;
      let bestD = Infinity;
      captions.current.forEach((el, i) => {
        if (!el) return;
        const r = el.getBoundingClientRect();
        const d = Math.abs(r.top + r.height / 2 - line);
        if (d < bestD) {
          bestD = d;
          best = i;
        }
      });
      setActive(best);
      setLive(true);
    };
    // One update per frame, however fast the scroll events come.
    const onScroll = () => {
      if (!frame) frame = requestAnimationFrame(pick);
    };
    onScroll();
    window.addEventListener("scroll", onScroll, { passive: true });
    window.addEventListener("resize", onScroll);
    return () => {
      window.removeEventListener("scroll", onScroll);
      window.removeEventListener("resize", onScroll);
      if (frame) cancelAnimationFrame(frame);
    };
  }, []);

  // A dot scrolls its caption up to the reading line, which then picks its screen.
  const jump = (i: number) => {
    const el = captions.current[i];
    if (!el) return;
    const top = el.getBoundingClientRect().top + window.scrollY - window.innerHeight * (isPhone() ? 0.55 : 0.3);
    window.scrollTo({ top, behavior: reduceMotion() ? "auto" : "smooth" });
  };

  return (
    <div data-scroll-mark="" className="relative grid md:grid-cols-[320px_1fr] md:gap-14">
      <div className="sticky top-0 z-[5] flex flex-col items-center justify-center self-start bg-[linear-gradient(hsl(var(--background))_88%,transparent)] pb-2.5 pt-3 md:h-svh md:bg-none md:p-0">
        <div className="relative aspect-[390/844] w-[min(46vw,190px)] overflow-hidden rounded-[26px] border-[6px] border-zinc-900 bg-background shadow-2xl dark:border-zinc-700 md:w-[270px] md:rounded-[34px] md:border-8">
          {SCREENS.map((s, i) => (
            <ScreenPicture key={s.file} s={s} on={i === active} />
          ))}
        </div>
        <div role="group" aria-label="Choose a screen" className="mt-3 flex justify-center gap-1.5">
          {SCREENS.map((s, i) => (
            <button
              key={s.file}
              type="button"
              aria-label={s.title}
              aria-current={i === active ? "true" : undefined}
              onClick={() => jump(i)}
              // The visible dot is small; the padding gives a finger more to hit.
              className="group -m-1 rounded-full p-1 focus-visible:outline-2 focus-visible:outline-ring"
            >
              <span
                className={`block h-2 rounded-full transition-all duration-300 ${i === active ? "w-[22px] bg-primary" : "w-2 bg-border group-hover:bg-muted-foreground"}`}
              />
            </button>
          ))}
        </div>
      </div>
      <ol aria-label="App screens" className="m-0 list-none p-0">
        {SCREENS.map((s, i) => {
          const on = i === active;
          return (
            <li
              key={s.file}
              data-active={on || undefined}
              className="flex min-h-[62vh] flex-col items-center pt-[6vh] text-center last:min-h-[44vh] md:min-h-[78vh] md:items-start md:justify-center md:pt-0 md:text-left md:last:min-h-[78vh]"
            >
              <div
                ref={(el) => {
                  captions.current[i] = el;
                }}
                className={`transition-[opacity,transform] duration-[400ms] motion-reduce:translate-y-0 motion-reduce:opacity-100 ${!live || on ? "translate-y-0 opacity-100" : "translate-y-2.5 opacity-25"}`}
              >
                <span className="text-[12px] font-extrabold tracking-wider text-muted-foreground">
                  {i + 1} / {SCREENS.length}
                </span>
                <h3 className="mb-1.5 mt-2 text-[24px] font-black leading-[1.15] tracking-tight md:text-[34px]">{s.title}</h3>
                <p className="m-0 max-w-[440px] text-[16px] text-muted-foreground md:text-[19px]">
                  {s.text}
                  {s.file === "s5-costs" && costLine && ` ${costLine}`}
                </p>
                <span className="mt-2.5 inline-block rounded-full bg-accent px-2 py-px text-[11px] font-extrabold text-accent-foreground">{s.tag}</span>
              </div>
            </li>
          );
        })}
      </ol>
    </div>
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
        <PhoneTour costLine={fee ? feeLine(fee) : undefined} />
      </div>
    </section>
  );
}
