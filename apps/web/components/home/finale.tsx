import { BUILDERS } from "@/lib/brand";
import { StartLink } from "./start-link";

// The page's last word and its call to action (design/mockups/home-finale-c-live.html,
// owner 2026-12-06): teal wrapping paper with a yellow ribbon and bow, and a card tucked
// in it. The gift ribbon (gift-ribbon.tsx) sets `data-open` here when the sign-up button
// (`[data-gift-open]`) comes into view: the bow bounces, the card's gift opens and the
// confetti spills out of it. The paper, ribbon, bow and gift are decoration only.
export function Finale({ open }: { open: boolean }) {
  const [james, aaron] = BUILDERS;
  return (
    <section
      aria-labelledby="finale-heading"
      data-finale=""
      className="group relative overflow-hidden bg-primary px-[18px] pb-14 pt-10 dark:bg-teal-950 md:px-8 md:pb-[72px] md:pt-14"
    >
      <div aria-hidden="true" className="absolute inset-0 bg-[radial-gradient(circle_at_12px_12px,rgba(255,255,255,.08)_3px,transparent_4px)] bg-[length:34px_34px]" />
      {/* On a phone the ribbon runs near the right edge, clear of the words; from md it's centred. */}
      <div aria-hidden="true" className="absolute inset-y-0 right-[34px] w-10 bg-sticker shadow-[inset_6px_0_0_rgba(0,0,0,.08)] md:left-[calc(50%-22px)] md:right-auto md:w-11" />
      <div aria-hidden="true" className="absolute inset-x-0 top-[84px] h-10 bg-sticker shadow-[inset_0_6px_0_rgba(0,0,0,.08)] md:top-[120px] md:h-11" />
      <svg
        data-finale-bow=""
        aria-hidden="true"
        viewBox="0 0 140 100"
        className="absolute -right-4 top-9 h-24 w-[136px] origin-[50%_60%] md:left-[calc(50%-70px)] md:right-auto md:top-[70px] md:h-[100px] md:w-[140px]"
      >
        <path d="M70 52 C40 10 6 18 18 48 C26 66 52 60 70 52 Z" fill="#fde047" stroke="#ca8a04" strokeWidth="2" />
        <path d="M70 52 C100 10 134 18 122 48 C114 66 88 60 70 52 Z" fill="#fde047" stroke="#ca8a04" strokeWidth="2" />
        <path d="M62 54 L46 96 L58 90 L66 98 L70 56 Z M78 54 L94 96 L82 90 L74 98 L70 56 Z" fill="hsl(var(--sticker))" stroke="#ca8a04" strokeWidth="2" />
        <circle cx="70" cy="52" r="11" fill="hsl(var(--sticker))" stroke="#ca8a04" strokeWidth="2" />
      </svg>
      <div className="relative z-[2] mx-auto mt-[120px] max-w-[640px] rounded-[20px] bg-background px-5 pb-6 pt-[30px] text-center text-foreground shadow-[0_24px_50px_rgba(0,0,0,.35)] md:mt-[150px] md:px-[30px] md:pb-7 md:pt-[34px]">
        {/* The small gift sitting on the card's top edge; the confetti spills from it. */}
        <div className="absolute -top-[46px] left-1/2 -translate-x-1/2">
          <svg data-finale-gift="" aria-hidden="true" viewBox="0 0 64 64" className="block h-16 w-16 overflow-visible drop-shadow-[0_6px_8px_rgba(0,0,0,.3)]">
            <g>
              <rect x="10" y="28" width="44" height="32" rx="5" fill="#0b7268" />
              <rect x="28.5" y="28" width="7" height="32" fill="hsl(var(--sticker))" />
            </g>
            {/* Reduced motion: the lid simply shows open. */}
            <g className="origin-[10px_26px] transition-transform duration-500 ease-[cubic-bezier(.2,1.6,.4,1)] motion-reduce:transition-none group-data-[open]:[transform:translate(-3px,-6px)_rotate(-22deg)]">
              <rect x="6" y="18" width="52" height="12" rx="4" fill="#14b8a6" />
              <rect x="28.5" y="18" width="7" height="12" fill="hsl(var(--sticker))" />
              <path d="M32 18 C22 4 10 9 18 18 Z M32 18 C42 4 54 9 46 18 Z" fill="hsl(var(--sticker))" stroke="#ca8a04" strokeWidth="1.2" />
            </g>
          </svg>
        </div>
        <h2 id="finale-heading" className="mt-1.5 text-[46px] font-black leading-[.95] tracking-[-.035em] md:text-[70px]">
          Gifting, handled{" "}
          <span className="ml-[.06em] inline-block -rotate-[4deg] rounded-[.12em] bg-sticker px-[.14em] text-sticker-foreground">AF.</span>
        </h2>
        <p className="mx-auto mb-[18px] mt-3.5 max-w-[40ch] text-[16px] text-muted-foreground">
          Free lists for everyone. A gift agent that buys only with your yes. Real costs only: no markup, no subscription.
        </p>
        <div className="mb-5 flex flex-wrap gap-2.5">
          <div className="flex flex-[1_1_220px] items-center gap-2.5 rounded-[14px] border px-3.5 py-2.5 text-left">
            <span className="rounded-md bg-sticker px-[7px] py-0.5 text-[11px] font-black uppercase tracking-wider text-sticker-foreground">Get</span>
            <div>
              <b className="block text-[16px]">Gift list</b>
              <span className="text-[13px] text-muted-foreground">Free. Share one link; nobody doubles up.</span>
            </div>
          </div>
          <div className="flex flex-[1_1_220px] items-center gap-2.5 rounded-[14px] border px-3.5 py-2.5 text-left">
            <span className="rounded-md bg-primary px-[7px] py-0.5 text-[11px] font-black uppercase tracking-wider text-primary-foreground">Give</span>
            <div>
              <b className="block text-[16px]">Gift concierge</b>
              <span className="text-[13px] text-muted-foreground">It remembers, finds and buys, with your yes.</span>
            </div>
          </div>
        </div>
        {/* The page's call to action. As it comes into view the button rumbles, then the gifts open. */}
        <div data-gift-open="">
          <StartLink
            open={open}
            variant="default"
            className="h-auto min-h-[54px] w-full rounded-[14px] text-[17px] font-black shadow-[0_6px_0_rgba(0,0,0,.18),0_10px_24px_rgba(11,114,104,.35)] md:w-auto md:px-[34px]"
          />
        </div>
        <p className="mb-0 mt-4 text-balance text-[14px] text-muted-foreground">
          Wrapped with care by{" "}
          <b className="text-foreground">
            <a href={james.linkedin} target="_blank" rel="noopener noreferrer" className="underline underline-offset-[3px]">
              James
            </a>
          </b>{" "}
          &amp;{" "}
          <b className="text-foreground">
            <a href={aaron.linkedin} target="_blank" rel="noopener noreferrer" className="underline underline-offset-[3px]">
              Aaron Allen
            </a>
          </b>
        </p>
      </div>
    </section>
  );
}
