import Link from "next/link";
import { Builders } from "@/components/home/builders";
import { HELLO_EMAIL, SUPPORT_EMAIL } from "@/lib/brand";

const link = "inline-flex min-h-11 items-center underline underline-offset-[3px] hover:text-foreground";

export function HomeFooter() {
  return (
    <footer className="border-t">
      <div className="mx-auto flex w-full max-w-5xl flex-wrap items-start justify-between gap-x-7 gap-y-1 px-4 py-3 text-[13px] text-muted-foreground md:px-8">
        <p className="py-3">
          GiftsAF · made by <Builders className="font-semibold text-foreground" />
        </p>
        <div className="flex flex-col">
          <span>
            Say hi, press, partnerships:{" "}
            <a href={`mailto:${HELLO_EMAIL}`} className={link}>
              {HELLO_EMAIL}
            </a>
          </span>
          <span>
            Help with an account, order or charge:{" "}
            <a href={`mailto:${SUPPORT_EMAIL}`} className={link}>
              {SUPPORT_EMAIL}
            </a>
          </span>
        </div>
        <div className="flex gap-x-5">
          <Link href="/feedback" className={link}>
            Feedback
          </Link>
          <Link href="/terms" className={link}>
            Terms
          </Link>
          <Link href="/privacy" className={link}>
            Privacy
          </Link>
        </div>
      </div>
    </footer>
  );
}
