"use client";

import { useEffect, useRef } from "react";

// Where the sparkles fly when the lid pops: six, evenly round the bow.
const SPARKS = Array.from({ length: 6 }, (_, k) => {
  const a = (k / 6) * Math.PI * 2;
  return { x: Math.cos(a) * 12, y: Math.sin(a) * 12, fill: k % 2 ? "hsl(var(--primary))" : "hsl(var(--sticker))" };
});

// The confetti that spills out of the finale card's gift and drifts down the screen when it
// opens: a mix of strips and dots.
const CONFETTI_COLORS = ["hsl(var(--sticker))", "#14b8a6", "#f97316", "#ec4899", "#38bdf8", "#dc2626", "#ffffff"];
const CONFETTI_PIECES = 44;

function spill(layer: HTMLElement, from: DOMRect) {
  const x0 = from.left + from.width / 2;
  const y0 = from.top + from.height / 3;
  const fall = window.innerHeight - y0 + 40;
  for (let k = 0; k < CONFETTI_PIECES; k++) {
    const piece = document.createElement("span");
    const w = 6 + Math.random() * 5;
    const dot = k % 4 === 0;
    piece.style.cssText = `position:absolute;left:${x0}px;top:${y0}px;width:${w}px;height:${dot ? w : w * 1.5}px;border-radius:${dot ? "50%" : "2px"};background:${CONFETTI_COLORS[k % CONFETTI_COLORS.length]};`;
    layer.append(piece);
    // A pop up and out of the box, then a slow, drifting fall to the bottom of the screen.
    const out = (Math.random() - 0.5) * 240;
    const up = 50 + Math.random() * 90;
    const drift = out * 1.4 + (Math.random() - 0.5) * 140;
    const spin = (Math.random() < 0.5 ? -1 : 1) * (360 + Math.random() * 720);
    piece
      .animate(
        [
          { transform: "translate(0, 0) rotate(0deg)", opacity: 1 },
          { transform: `translate(${out}px, ${-up}px) rotate(${spin * 0.15}deg)`, opacity: 1, offset: 0.12 },
          { transform: `translate(${drift}px, ${fall * 0.7}px) rotate(${spin * 0.75}deg)`, opacity: 1, offset: 0.75 },
          { transform: `translate(${drift * 1.1}px, ${fall + 20}px) rotate(${spin}deg)`, opacity: 0 },
        ],
        { duration: 2200 + Math.random() * 1300, delay: Math.random() * 200, easing: "cubic-bezier(.25,.6,.45,1)", fill: "forwards" },
      )
      // A cancelled animation rejects; either way the piece goes.
      .finished.then(
        () => piece.remove(),
        () => piece.remove(),
      );
  }
}

// One shake and a ring of light round the sign-up button: it "sets off" the gift. The
// finale's bow gives a small bounce with it.
function rumble(button: Element | null, bow: Element | null) {
  bow?.animate([{ transform: "scale(1)" }, { transform: "scale(1.12) rotate(-4deg)" }, { transform: "scale(1)" }], { duration: 500, delay: 250 });
  if (!button) return;
  button.animate(
    [
      { transform: "translateX(0) scale(1)", boxShadow: "0 0 0 0 hsl(var(--primary) / 0.55)" },
      { transform: "translateX(-4px) rotate(-1.5deg) scale(1.04)", offset: 0.15 },
      { transform: "translateX(4px) rotate(1.5deg) scale(1.04)", offset: 0.3 },
      { transform: "translateX(-3px) rotate(-1deg) scale(1.03)", offset: 0.45 },
      { transform: "translateX(2px) rotate(.5deg) scale(1.02)", offset: 0.6 },
      { transform: "translateX(0) scale(1)", boxShadow: "0 0 0 14px hsl(var(--primary) / 0)" },
    ],
    { duration: 650, easing: "ease-out" },
  );
}

// The home page's scroll progress (design/mockups/home-scroll-tour.html): a thin bar
// along the top with a small gift riding its end. The gift wiggles as each section
// starts. When the finale's sign-up button (`[data-gift-open]`) comes into view, the
// button rumbles, then this gift and the finale card's gift (`[data-finale]`) both open,
// with confetti from the card's gift. Scrolling back above closes both again.
// Decoration only, so screen readers skip it.
// Everything moves with transforms set straight on the elements, once per frame,
// so scrolling never re-renders React or lays the page out again.
export function GiftRibbon() {
  const root = useRef<HTMLDivElement>(null);
  const gift = useRef<SVGSVGElement>(null);
  const confetti = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const el = root.current;
    const svg = gift.current;
    if (!el || !svg) return;
    const still = () => window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false;
    const marks = Array.from(document.querySelectorAll("main > section, [data-scroll-mark]"));
    const cta = document.querySelector("[data-gift-open]");
    const finale = document.querySelector("[data-finale]");
    const finaleGift = finale?.querySelector("[data-finale-gift]") ?? null;
    const setOpen = (on: boolean) => {
      el.toggleAttribute("data-open", on);
      finale?.toggleAttribute("data-open", on);
    };
    const sparks = Array.from(svg.querySelectorAll<SVGCircleElement>("[data-spark]"));
    let passed = -1;
    let opened = false;
    let frame = 0;
    let pop = 0;

    const update = () => {
      frame = 0;
      const doc = document.documentElement;
      const h = window.innerHeight;
      const max = doc.scrollHeight - h;
      const p = max > 0 ? Math.min(1, Math.max(0, window.scrollY / max)) : 0;
      // Read every position first, then write.
      const now = marks.filter((m) => m.getBoundingClientRect().top < h * 0.5).length;
      const open = cta ? cta.getBoundingClientRect().top < h * 0.8 : false;

      el.style.setProperty("--p", String(p));
      // At the very top the gift would sit on the logo, so it only shows once you scroll.
      el.toggleAttribute("data-moving", window.scrollY > 24);
      if (passed >= 0 && now > passed && !still()) {
        svg.animate([{ rotate: "0deg" }, { rotate: "-8deg" }, { rotate: "8deg" }, { rotate: "0deg" }], { duration: 450, easing: "ease" });
      }
      passed = now;
      if (open !== opened) {
        opened = open;
        window.clearTimeout(pop);
        if (!open) setOpen(false);
        else if (still()) setOpen(true);
        else {
          // The button rumbles first and the gift pops a beat later, so the button reads as
          // what set it off.
          rumble(cta?.querySelector("a, button") ?? null, finale?.querySelector("[data-finale-bow]") ?? null);
          pop = window.setTimeout(() => {
            if (!opened) return;
            setOpen(true);
            if (confetti.current) spill(confetti.current, (finaleGift ?? svg).getBoundingClientRect());
            for (const [k, s] of sparks.entries()) {
              const { x, y } = SPARKS[k];
              s.animate(
                [
                  { opacity: 1, transform: "translate(0, 0)" },
                  { opacity: 0, transform: `translate(${x}px, ${y}px)` },
                ],
                { duration: 900, easing: "ease-out" },
              );
            }
          }, 450);
        }
      }
    };
    const onScroll = () => {
      if (!frame) frame = requestAnimationFrame(update);
    };
    onScroll();
    window.addEventListener("scroll", onScroll, { passive: true });
    window.addEventListener("resize", onScroll);
    return () => {
      window.removeEventListener("scroll", onScroll);
      window.removeEventListener("resize", onScroll);
      if (frame) cancelAnimationFrame(frame);
      window.clearTimeout(pop);
    };
  }, []);

  return (
    <>
      {/* Confetti falls over the whole screen, outside the clipped bar; it never takes a tap. */}
      <div ref={confetti} aria-hidden="true" className="pointer-events-none fixed inset-0 z-[59] overflow-hidden" />
      {/* Tall enough for the gift and clipped, so the gift never widens the page. The gift hangs
          just under the bar, which leaves its lid room to pop open on screen. */}
      <div ref={root} aria-hidden="true" data-testid="gift-ribbon" className="group pointer-events-none fixed inset-x-0 top-0 z-[60] h-9 overflow-hidden">
        <div className="h-1 w-full origin-left scale-x-[var(--p,0)] rounded-r-sm bg-primary" />
        <div className="absolute left-0 top-1.5 w-[calc(100%-26px)] translate-x-[calc(var(--p,0)*100%)] opacity-0 transition-opacity duration-300 group-data-[moving]:opacity-100">
          <svg ref={gift} viewBox="0 0 26 26" className="block h-[26px] w-[26px] origin-bottom drop-shadow-md">
            <g>
              <rect x="4" y="11" width="18" height="13" rx="2.5" fill="hsl(var(--primary))" />
              <rect x="11.5" y="11" width="3" height="13" fill="hsl(var(--sticker))" />
            </g>
            <g className="origin-[4px_11px] transition-transform duration-500 ease-[cubic-bezier(.2,1.6,.4,1)] motion-reduce:transition-none group-data-[open]:[transform:translate(-3px,-5px)_rotate(-30deg)]">
              <rect x="2.5" y="7" width="21" height="5" rx="2" fill="hsl(var(--primary))" />
              <rect x="2.5" y="7" width="21" height="5" rx="2" fill="white" fillOpacity="0.18" />
              <rect x="11.5" y="7" width="3" height="5" fill="hsl(var(--sticker))" />
              <path d="M13 7 C9 2 5 4 8 7 Z M13 7 C17 2 21 4 18 7 Z" fill="hsl(var(--sticker))" />
            </g>
            {SPARKS.map((s, k) => (
              <circle key={k} data-spark="" r="1.6" cx="13" cy="9" fill={s.fill} opacity="0" />
            ))}
          </svg>
        </div>
      </div>
    </>
  );
}
