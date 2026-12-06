import type { ReactNode } from "react";

// How the fee is explained, in one wording wherever it appears: on the app
// tour's last screen and on the terms page. (The home page's pricing section gave way
// to the wrapped-present finale; its cost detail lives in the FAQ.)
// The lines aren't called exact, because the running share is an estimate.
export function Pricing({ children }: { children?: ReactNode }) {
  return (
    <section aria-labelledby="pricing-heading" className="flex flex-col gap-3 text-left">
      <h2 id="pricing-heading" className="text-[24px] font-extrabold leading-[1.15] tracking-tight md:text-[30px]">
        You pay the gift, plus what it costs us. That&apos;s it.
      </h2>
      <p className="text-[16px]">
        GiftsAF has no markup or subscription, and we don&apos;t earn a commission on the gifts we buy for you.
      </p>
      <p className="text-[16px]">Each gift carries a small fee that passes our real costs straight through:</p>
      <ul className="ml-5 list-disc text-[16px]">
        <li>the store order</li>
        <li>the AI that finds ideas, including the ones nobody picks</li>
        <li>the infrastructure that runs the app</li>
        <li>the card company&apos;s cut</li>
      </ul>
      <p className="text-[16px]">
        Every gift&apos;s fee breakdown shows those lines. We all share the cost of keeping GiftsAF going, so it stays
        cheap for everyone.
      </p>
      {children}
    </section>
  );
}
