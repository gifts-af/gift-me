import type { Metadata } from "next";
import Link from "next/link";
import type { ReactNode } from "react";
import { HomeFooter } from "@/components/home/home-footer";
import { HomeTopBar } from "@/components/home/home-top-bar";
import { APP_NAME, SUPPORT_EMAIL } from "@/lib/brand";
import { FEE_LONG_BODY, FEE_LONG_HEAD } from "@/lib/fee-wording";

export const metadata: Metadata = {
  title: `Terms · ${APP_NAME}`,
  description: `The plain rules for using ${APP_NAME}: lists, buying gifts, the fee, and what we're responsible for.`,
  alternates: { canonical: "/terms" },
};

const LINK = "font-semibold text-primary underline-offset-2 hover:underline";

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="flex flex-col gap-2">
      <h2 className="text-[19px] font-bold tracking-tight">{title}</h2>
      {children}
    </section>
  );
}

// The terms, in plain words and the privacy page's style. Public, like /privacy.
// It names the service, never a person. The owner reads it before it goes live;
// it is not legal advice.
export default function TermsPage() {
  return (
    <div className="min-h-svh bg-background text-foreground">
      <HomeTopBar />
      <main className="mx-auto flex w-full max-w-2xl flex-col gap-7 px-4 pb-12 pt-6 text-[15px] leading-relaxed">
        <div className="flex flex-col gap-1.5">
          <h1 className="text-[28px] font-extrabold leading-tight tracking-tight">Terms</h1>
          <p className="text-muted-foreground">Last updated 4 December 2026</p>
        </div>

        <p>
          <strong>The short version:</strong> {APP_NAME} helps you keep gift lists and buy gifts for people you care
          about. You approve every gift before we buy it, you pay the gift plus a small at-cost fee, and you never pay
          more than the <strong>most we told you we&apos;d charge</strong>.
        </p>

        <Section title="What GiftsAF does">
          <p>
            {APP_NAME} lets you make wish lists, share them with a link, remember the people and dates that matter to you,
            suggest gifts, and, when you say yes, buy a gift and have it shipped.
          </p>
        </Section>

        <Section title="Your account">
          <p>
            You need an account to make lists, claim gifts or buy. Give us a real email, keep your sign-in to yourself, and
            tell us if you think someone else has got into your account. You&apos;re responsible for what happens under it.
            You can ask us to erase your account at any time; see the{" "}
            <Link href="/privacy" className={LINK}>
              Privacy policy
            </Link>
            .
          </p>
        </Section>

        <Section title="Lists and claims">
          <p>
            Anyone with a list&apos;s link can see it. Only share a link with people you want to see the list. When
            someone claims a gift, other people with the link can see it&apos;s taken, so nobody doubles up. The
            person whose list it is can&apos;t until a week after the occasion, so their gifts stay a surprise. Then the
            claimed gifts move to the bottom of the list, with who gave each, for everyone with the link. A claim is a promise between
            people; {APP_NAME} doesn&apos;t hold anyone to it unless you also ask us to buy the gift.
          </p>
        </Section>

        <Section title="Buying a gift">
          <p>
            You approve every gift before we buy it. Before you do, we show what the gift costs, our fee, the total,
            and the <strong>most we&apos;d charge</strong> if the store&apos;s price changes before we order. You never
            pay more than that: if the price goes above it, we
            don&apos;t buy the gift and we tell you, and if a charge ever comes out higher, we refund the difference.
          </p>
          <p>
            We charge your card when we order the gift, and we email you when it&apos;s ordered. If a gift can&apos;t be
            bought, we don&apos;t charge you, or we refund the whole charge, fee included. Your bank may show a pending hold
            for a while; it drops off.
          </p>
          {/* Placeholder: the owner confirms the seller line before card payments are switched on. */}
          <p>
            {APP_NAME} charges your card and places the order with the store, which ships the gift. Your card
            statement shows {APP_NAME}.
          </p>
        </Section>

        <Section title="The fee">
          <p>
            <strong>{FEE_LONG_HEAD}</strong> {FEE_LONG_BODY}
          </p>
          <p>
            Each gift&apos;s fee breakdown has four lines: <strong>Ordering</strong>, paid to the ordering service that
            buys the gift from the store ({APP_NAME} keeps none of it); <strong>AI suggestions</strong>, for the AI ideas
            and the store lookups that price them; <strong>Hosting</strong>, for the infrastructure that runs the app;
            and <strong>Card fee</strong>, what the card company charges. AI suggestions and Hosting are our estimates
            per gift, and the breakdown says so.
          </p>
        </Section>

        <Section title="Cancellations and returns">
          <p>
            You can cancel a gift until we send the order. Once it&apos;s ordered, the store&apos;s own cancellation and
            return rules apply. If the store cancels, we refund the whole charge, fee included. If you want to return a gift you
            bought, write to us and we&apos;ll help sort it out with the store.
          </p>
        </Section>

        <Section title="Deliveries">
          <p>
            We choose gifts that should arrive by the date you gave us, and we tell you if one won&apos;t. Delivery
            times come from the store and the carrier, so we can&apos;t promise a date. You&apos;re responsible for the
            address you gave us, or that the person gave us, being right.
          </p>
        </Section>

        <Section title="Using GiftsAF fairly">
          <ul className="list-disc pl-5">
            <li>Don&apos;t use {APP_NAME} to break the law, or to harass or deceive anyone.</li>
            <li>Only add other people&apos;s details if you have a good reason to have them.</li>
            <li>Don&apos;t try to get around our limits, break in, or overload the service.</li>
            <li>Don&apos;t use a card that isn&apos;t yours.</li>
          </ul>
          <p>We may close an account that does.</p>
        </Section>

        <Section title="Privacy">
          <p>
            What we collect, who handles it and how to have it erased is in the{" "}
            <Link href="/privacy" className={LINK}>
              Privacy policy
            </Link>
            .
          </p>
        </Section>

        <Section title="Our responsibility">
          <p>
            We do our best, but {APP_NAME} is provided as it is. Gift ideas and prices are suggestions, and a store
            can run out of something or change a price. We&apos;re not responsible for losses we couldn&apos;t reasonably
            foresee, or for problems with a gift after the store has shipped it. Our responsibility for any one gift is
            never more than what you paid for it. None of this limits what the law says we can&apos;t limit.
          </p>
        </Section>

        <Section title="Changes">
          <p>
            We may change these terms. When we do, the date at the top changes, and if it matters we email you. Using{" "}
            {APP_NAME} after that means you accept them.
          </p>
        </Section>

        <Section title="Reaching us">
          <p>
            Write to{" "}
            <a href={`mailto:${SUPPORT_EMAIL}`} className={LINK}>
              {SUPPORT_EMAIL}
            </a>
            , or use{" "}
            <Link href="/feedback" className={LINK}>
              Feedback
            </Link>
            .
          </p>
        </Section>
      </main>
      <HomeFooter />
    </div>
  );
}
