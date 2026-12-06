import Link from "next/link";
import { StartLink } from "@/components/home/start-link";
import { Builders } from "@/components/home/builders";
import { ListCard } from "@/components/home/list-card";

// The top of the home page: the message first (planning/strategy.md > The
// message, planning decision 71) with a real gift list beside it, so list
// makers see their way in too, then the four promises that back it up. The
// real screens below are the proof (app-screens.tsx).
// `open` is whether the concierge is taking new people (app_settings
// concierge_open). Closed, it doesn't promise a card or gift ideas.
export function Hook({ open }: { open: boolean }) {
  return (
    <section className="mx-auto grid w-full max-w-5xl items-start gap-7 px-4 pb-6 pt-6 md:grid-cols-[1.25fr_0.75fr] md:px-8 md:pb-8 md:pt-14">
      <div className="flex flex-col gap-4">
        <span className="-rotate-2 self-start rounded-lg bg-sticker px-2.5 py-1 text-[14px] font-extrabold text-sticker-foreground">
          Your gift agent
        </span>
        <h1 className="max-w-4xl text-[38px] font-black leading-[1.03] tracking-tight md:text-[60px]">
          An AI that shops for your people. Only with your yes.
        </h1>
        <p className="max-w-2xl text-[17px] text-muted-foreground md:text-[20px]">
          GiftsAF brings agentic shopping to everyday people. It remembers everyone you buy for, finds the gift that
          fits, and buys it once you approve.
        </p>
        <p className="max-w-prose text-[15px] md:text-[16px]">
          {open
            ? "Free to set up. Add a card when you want gift ideas. Nothing is bought without your yes."
            : "Your people and lists are free as always. The concierge isn't taking new people right now."}
        </p>
        {/* One button: the tour (/tour) left the first screen to save room. */}
        <div className="flex flex-col gap-3 md:flex-row">
          <StartLink open={open} variant="default" />
        </div>
        <Link
          href="/auth/login"
          className="inline-flex min-h-11 items-center self-center text-[14px] text-muted-foreground underline underline-offset-[3px] hover:text-foreground md:self-start"
        >
          Already have an account? Sign in
        </Link>
      </div>
      {/* After the buttons in the page order, so on a phone it comes right under them. */}
      <ListCard />
    </section>
  );
}

const promises = [
  {
    title: "It does the work",
    body: (
      <>
        Remembers the dates, learns what they like, finds the gift. <b>You just say yes.</b>
      </>
    ),
  },
  {
    title: "Safe by design",
    body: (
      <>
        You approve every purchase and see the most you&apos;ll pay first. <b>Your card stays with Stripe.</b> Built
        security-first by <Builders className="font-bold text-foreground" />.
      </>
    ),
  },
  {
    title: "Real costs only",
    body: (
      <>
        The store, shipping and tax, the ordering service, the AI, hosting and the card fee, passed through at cost.{" "}
        <b>No markup, no subscription.</b>
      </>
    ),
  },
  {
    title: "Honest, always",
    body: (
      <>
        You hear when it&apos;s ordered and when it&apos;s delivered. <b>If something goes wrong, you hear right away</b>,
        with what happens next.
      </>
    ),
  },
];

export function Promises() {
  return (
    // Two by two beside the launch video in "Get gifts. Give gifts." (app-screens.tsx).
    <section aria-label="What we promise" className="grid gap-3 text-left sm:grid-cols-2">
      {promises.map((p, i) => (
        <article key={p.title} className="rounded-2xl border bg-card p-4 text-card-foreground">
          <h3 className="mb-1.5 flex items-center gap-2 text-[17px] font-extrabold">
            <span aria-hidden="true" className="grid size-6 place-items-center rounded-full bg-accent text-[13px] text-accent-foreground">
              {i + 1}
            </span>
            {p.title}
          </h3>
          <p className="text-[15px] text-muted-foreground [&_b]:font-semibold [&_b]:text-foreground">{p.body}</p>
        </article>
      ))}
    </section>
  );
}
