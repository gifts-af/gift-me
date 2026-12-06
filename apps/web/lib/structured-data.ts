import { APP_NAME, APP_PITCH, BUILDERS, HELLO_EMAIL, SUPPORT_EMAIL } from "@/lib/brand";
import { answerText, type Faq } from "@/lib/faq";

// The home page's structured data (schema.org JSON-LD) for search engines and AI assistants.
// The FAQPage is built from the same questions the page shows, so the two can't disagree.

export const APP_DESCRIPTION =
  "A free shared gift list for family and friends, plus an AI shopping agent that remembers your people and dates, finds the gift, and buys it only with your yes.";

export function homeStructuredData(site: string, faq: Faq[]): Record<string, unknown>[] {
  const org = `${site}/#organization`;
  return [
    {
      "@context": "https://schema.org",
      "@type": "FAQPage",
      mainEntity: faq.map((f) => ({
        "@type": "Question",
        name: f.question,
        acceptedAnswer: { "@type": "Answer", text: answerText(f.answer) },
      })),
    },
    {
      "@context": "https://schema.org",
      "@type": "Organization",
      "@id": org,
      name: APP_NAME,
      url: site,
      logo: `${site}/brand-icon.png`,
      email: HELLO_EMAIL,
      contactPoint: [
        { "@type": "ContactPoint", contactType: "customer support", email: SUPPORT_EMAIL },
        { "@type": "ContactPoint", contactType: "general", email: HELLO_EMAIL },
      ],
      // James first, always (lib/brand.ts).
      founder: BUILDERS.map((b) => ({ "@type": "Person", name: b.name, sameAs: b.linkedin })),
    },
    {
      "@context": "https://schema.org",
      "@type": "WebApplication",
      name: APP_NAME,
      url: site,
      applicationCategory: "ShoppingApplication",
      operatingSystem: "Any (web browser)",
      description: `${APP_DESCRIPTION} ${APP_PITCH}`,
      offers: { "@type": "Offer", price: "0", priceCurrency: "USD", description: "The gift list is free, with no card." },
      publisher: { "@id": org },
    },
  ];
}

/** For a <script type="application/ld+json">: `<` is escaped so no text can close the tag. */
export function jsonLdHtml(data: unknown): string {
  return JSON.stringify(data).replace(/</g, "\\u003c");
}
