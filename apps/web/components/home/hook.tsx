import Link from "next/link";
import { HeroCallout } from "@/components/home/hero-callout";
import { StartLink } from "@/components/home/start-link";
import { Button } from "@/components/ui/button";
import { PickPreview } from "./pick-preview";

// `open` is whether the concierge is taking new people (app_settings
// concierge_open). Closed, it doesn't promise a card or gift ideas.
export function Hook({ open }: { open: boolean }) {
  return (
    <section className="mx-auto grid w-full max-w-5xl gap-8 px-4 pb-10 pt-4 md:grid-cols-[1.1fr_0.9fr] md:items-center md:px-8 md:py-16">
      <div data-testid="hook-text" className="flex flex-col gap-4">
        <HeroCallout icon="🎂" label="Reminder" text={<>Mom&apos;s birthday is Saturday <span aria-hidden="true">👀</span></>} />
        {/* An h2 since ALL-71: the list hero above has the page's h1. */}
        <h2 className="text-[34px] font-extrabold leading-[1.05] tracking-tight md:text-[52px]">Gifting, handled AF.</h2>
        <p className="max-w-prose text-[16px] text-muted-foreground md:text-[18px]">
          We remember the dates, find the gift, and ship it. You just tap yes.
        </p>
        <p className="max-w-prose text-[15px] md:text-[16px]">
          {open
            ? "Free to set up. Add a card when you want gift ideas. Nothing is bought without your yes."
            : "Your people and lists are free as always. The concierge isn't taking new people right now."}
        </p>
        <div className="flex flex-col gap-3 md:flex-row md:flex-wrap">
          <Button asChild>
            <Link href="/tour">Take the tour</Link>
          </Button>
          <StartLink open={open} variant="secondary" />
        </div>
        <Link
          href="/auth/login"
          className="inline-flex min-h-11 items-center self-center text-[14px] text-muted-foreground underline underline-offset-[3px] hover:text-foreground md:self-start"
        >
          Already have an account? Sign in
        </Link>
      </div>
      <div className="hidden md:block">
        <PickPreview />
      </div>
    </section>
  );
}
