import type { Metadata } from "next";
import { Features } from "@/components/home/features";
import { FaqSection } from "@/components/home/faq";
import { Feedback } from "@/components/home/feedback";
import { HomeFooter } from "@/components/home/home-footer";
import { HomeTopBar } from "@/components/home/home-top-bar";
import { AppScreens } from "@/components/home/app-screens";
import { GiftRibbon } from "@/components/home/gift-ribbon";
import { Hook, Promises } from "@/components/home/hook";
import { Pricing } from "@/components/home/pricing";
import { StartLink } from "@/components/home/start-link";
import { APP_NAME } from "@/lib/brand";
import { conciergeOpenNow } from "@/lib/concierge-open";
import { homeFaq } from "@/lib/faq";
import { COST_SCREEN, FAQ_EXAMPLE_GOODS_CENTS, feeExampleNow } from "@/lib/fee-example";
import { siteUrl } from "@/lib/site-url";
import { homeStructuredData, jsonLdHtml } from "@/lib/structured-data";

// The public home page (ALL-46). Signed-out visitors to "/" see it (proxy.ts
// rewrites there); signed-in users keep their app home. Light and dark follow
// the browser, like the rest of the app. It leads with the message and a real
// shared list, then the launch video beside the promises and real app screens as proof.
export const metadata: Metadata = {
  title: APP_NAME,
  description:
    "Gifting, handled AF. A free shared gift list for family and friends, and an AI shopping agent that remembers the dates and finds the gift. You tap yes; it's ordered and delivered.",
  // "/" shows this page to signed-out visitors, so "/" is its one address for search engines.
  alternates: { canonical: "/" },
};

export default async function WelcomePage() {
  const [open, fee, faqFee] = await Promise.all([
    conciergeOpenNow(),
    feeExampleNow(COST_SCREEN.goodsCents),
    feeExampleNow(FAQ_EXAMPLE_GOODS_CENTS),
  ]);
  // The FAQ's cost answer works out the live fee (T23) on a round example price.
  const faq = homeFaq(faqFee && { goodsCents: FAQ_EXAMPLE_GOODS_CENTS, fee: faqFee });
  return (
    <div className="min-h-svh bg-background text-foreground">
      <GiftRibbon />
      <HomeTopBar />
      {/* The ribbon's gift wiggles as each section of main starts (and at the phone tour). */}
      <main>
        <Hook open={open} />
        <AppScreens fee={fee && { ...fee, thenCents: COST_SCREEN.feeCents }} promises={<Promises />} />
        <section className="border-t">
          <div className="mx-auto w-full max-w-3xl px-4 py-10 md:px-8 md:py-16">
            <Pricing>
              {/* The page's call to action. The ribbon's gift opens as it comes into view, after
                  the button gives a little rumble. */}
              <div className="pt-1" data-gift-open="">
                <StartLink open={open} variant="default" />
              </div>
            </Pricing>
          </div>
        </section>
        <Features />
        <Feedback />
        <FaqSection faq={faq} />
      </main>
      <HomeFooter />
      {homeStructuredData(siteUrl(), faq).map((data) => (
        <script
          key={String(data["@type"])}
          type="application/ld+json"
          dangerouslySetInnerHTML={{ __html: jsonLdHtml(data) }}
        />
      ))}
    </div>
  );
}
