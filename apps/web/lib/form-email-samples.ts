import { renderEmail } from "@/lib/email-layout";

// One rendered sample of each email the feedback form sends, for the gallery and the phone-layout test (e2e/emails.spec.ts, through `pnpm email:html`).
export function sampleFormEmails(): { name: string; html: string }[] {
  const feedback = renderEmail({
    heading: "GiftsAF feedback",
    paragraphs: ["The share link opened a blank page on my phone the first time, then worked after a refresh."],
    footer: "From jordan.rivera@example.com. Reply to answer.",
    internal: true,
  });
  return [
    { name: "feedback-owner", html: feedback.html },
  ];
}
