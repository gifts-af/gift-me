import Link from "next/link";

// Inline in the sentence but 44px tall to tap; the negative margin keeps the line short.
const LINK = "-my-3.5 inline-flex min-h-11 items-center text-foreground underline underline-offset-[3px] hover:text-primary";

// One quiet line where someone commits to something (signing in, buying, adding
// a card): what they agree to, with Terms and Privacy one tap away.
export function LegalLine({ action, className = "" }: { action: string; className?: string }) {
  return (
    <p className={`text-center text-[13px] text-muted-foreground ${className}`}>
      By {action} you agree to our{" "}
      <Link href="/terms" className={LINK}>
        Terms
      </Link>{" "}
      and{" "}
      <Link href="/privacy" className={LINK}>
        Privacy Policy
      </Link>
      .
    </p>
  );
}
