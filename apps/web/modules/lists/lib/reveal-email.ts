import { occasionWords, type RevealOccasion } from "@gifts-af/core";
import { renderEmail } from "@/lib/email-layout";

/**
 * The one email a reveal sends its owner. A greeting and a link only: gift and claimer names stay
 * on our site, out of the email vendor (How we work 10, T42).
 */
export function revealEmail(occasions: RevealOccasion[], siteUrl: string): { subject: string; html: string; text: string } {
  const subject = `Hope you had a great ${occasionWords(occasions)}!`;
  const { html, text } = renderEmail({
    heading: subject,
    paragraphs: ["See who your gifts were from on your list."],
    button: { label: "See your gifts", url: `${siteUrl}/lists` },
  });
  return { subject, html, text };
}
