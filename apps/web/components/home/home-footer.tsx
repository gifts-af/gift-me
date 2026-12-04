import Link from "next/link";
import { Builders } from "@/components/home/builders";
import { HELLO_EMAIL, SUPPORT_EMAIL } from "@/lib/brand";

const link = "inline-flex min-h-11 items-center underline underline-offset-[3px] hover:text-foreground";

// One line (owner, 2026-12-04, footer option A): the credit on the left, short
// labelled links on the right. Contact is hello@, Help is support@.
export function HomeFooter() {
  return (
    <footer className="border-t">
      <div className="mx-auto flex w-full max-w-5xl flex-wrap items-center justify-between gap-x-6 gap-y-1 px-4 py-3 text-[13px] text-muted-foreground md:px-8">
        <p>
          GiftsAF · Made by <Builders className="font-bold text-foreground" />
        </p>
        <nav aria-label="Footer" className="flex flex-wrap gap-x-5">
          <a href={`mailto:${HELLO_EMAIL}`} className={link}>
            Contact
          </a>
          <a href={`mailto:${SUPPORT_EMAIL}`} className={link}>
            Help
          </a>
          <Link href="/feedback" className={link}>
            Feedback
          </Link>
          <Link href="/terms" className={link}>
            Terms
          </Link>
          <Link href="/privacy" className={link}>
            Privacy
          </Link>
        </nav>
      </div>
    </footer>
  );
}
