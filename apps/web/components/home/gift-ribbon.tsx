"use client";

import { useEffect, useRef } from "react";

// Where the sparkles fly when the lid pops: six, evenly round the bow.
const SPARKS = Array.from({ length: 6 }, (_, k) => {
  const a = (k / 6) * Math.PI * 2;
  return { x: Math.cos(a) * 12, y: Math.sin(a) * 12, fill: k % 2 ? "hsl(var(--primary))" : "hsl(var(--sticker))" };
});

// The home page's scroll progress (design/mockups/home-scroll-tour.html): a thin bar
// along the top with a small gift riding its end. The gift wiggles as each section
// starts, and its lid pops open when the pricing section's sign-up button
// (`[data-gift-open]`) comes into view. Decoration only, so screen readers skip it.
// Everything moves with transforms set straight on the elements, once per frame,
// so scrolling never re-renders React or lays the page out again.
export function GiftRibbon() {
  const root = useRef<HTMLDivElement>(null);
  const gift = useRef<SVGSVGElement>(null);

  useEffect(() => {
    const el = root.current;
    const svg = gift.current;
    if (!el || !svg) return;
    const still = () => window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false;
    const marks = Array.from(document.querySelectorAll("main > section, [data-scroll-mark]"));
    const cta = document.querySelector("[data-gift-open]");
    const sparks = Array.from(svg.querySelectorAll<SVGCircleElement>("[data-spark]"));
    let passed = -1;
    let opened = false;
    let frame = 0;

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
      if (passed >= 0 && now > passed && !still()) {
        svg.animate([{ rotate: "0deg" }, { rotate: "-8deg" }, { rotate: "8deg" }, { rotate: "0deg" }], { duration: 450, easing: "ease" });
      }
      passed = now;
      if (open !== opened) {
        opened = open;
        el.toggleAttribute("data-open", open);
        if (open && !still()) {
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
    };
  }, []);

  return (
    // Tall enough for the gift and clipped, so the gift never widens the page. The gift hangs
    // just under the bar, which leaves its lid room to pop open on screen.
    <div ref={root} aria-hidden="true" data-testid="gift-ribbon" className="group pointer-events-none fixed inset-x-0 top-0 z-[60] h-9 overflow-hidden">
      <div className="h-1 w-full origin-left scale-x-[var(--p,0)] rounded-r-sm bg-primary" />
      <div className="absolute left-0 top-1.5 w-[calc(100%-26px)] translate-x-[calc(var(--p,0)*100%)]">
        <svg ref={gift} viewBox="0 0 26 26" className="block h-[26px] w-[26px] origin-bottom drop-shadow-md">
          <g>
            <rect x="4" y="11" width="18" height="13" rx="2.5" fill="hsl(var(--primary))" />
            <rect x="11.5" y="11" width="3" height="13" fill="hsl(var(--sticker))" />
          </g>
          <g className="origin-[4px_11px] transition-transform duration-500 ease-[cubic-bezier(.2,1.6,.4,1)] group-data-[open]:[transform:translate(-2px,-3px)_rotate(-20deg)]">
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
  );
}
