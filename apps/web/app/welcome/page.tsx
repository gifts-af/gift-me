import type { Metadata } from "next";
import { Features } from "@/components/home/features";
import { Feedback } from "@/components/home/feedback";
import { HomeFooter } from "@/components/home/home-footer";
import { HomeTopBar } from "@/components/home/home-top-bar";
import { AppScreens } from "@/components/home/app-screens";
import { Hook, Promises } from "@/components/home/hook";
import { Pricing } from "@/components/home/pricing";
import { StartLink } from "@/components/home/start-link";
import { Reviews } from "@/components/home/reviews";
import { Steps } from "@/components/home/steps";
import { APP_NAME } from "@/lib/brand";
import { conciergeOpenNow } from "@/lib/concierge-open";
import { COST_SCREEN, feeExampleNow } from "@/lib/fee-example";

// The public home page (ALL-46). Signed-out visitors to "/" see it (proxy.ts
// rewrites there); signed-in users keep their app home. Light and dark follow
// the browser, like the rest of the app. It leads with the message and a real
// shared list, then the launch video beside the promises and real app screens as proof.
export const metadata: Metadata = {
  title: APP_NAME,
  description:
    "Gifting, handled AF. We remember the dates and find the gift. You tap yes; it's ordered and delivered.",
};

export default async function WelcomePage() {
  const [open, fee] = await Promise.all([conciergeOpenNow(), feeExampleNow(COST_SCREEN.goodsCents)]);
  return (
    <div className="min-h-svh bg-background text-foreground">
      <HomeTopBar howItWorks />
      <main>
        <Hook open={open} />
        <AppScreens fee={fee && { ...fee, thenCents: COST_SCREEN.feeCents }} promises={<Promises />} />
        <section className="border-t">
          <div className="mx-auto w-full max-w-3xl px-4 py-10 md:px-8 md:py-16">
            <Pricing>
              <div className="pt-1">
                <StartLink open={open} variant="secondary" />
              </div>
            </Pricing>
          </div>
        </section>
        <Features />
        <Reviews />
        <Steps />
        <Feedback />
      </main>
      <HomeFooter />
    </div>
  );
}
