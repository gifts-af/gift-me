import { ChevronRight, CircleCheck, Gift } from "lucide-react";
import Link from "next/link";
import type { ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { withNext } from "@/lib/safe-next";
import { cn } from "@/lib/utils";
import { SafariSignInNote } from "./safari-sign-in-note";

/** Where My list's "Install the iPhone shortcut" link goes. */
export const SHORTCUT_HOW_TO_PATH = "/iphone-shortcut";

// The drawn iPhone screens use the phone's own greys and blue, not the app's,
// so they read as "this is what you'll see on your phone". Teal marks the tap.
const SCREEN =
  "flex min-w-0 max-w-[200px] flex-1 flex-col gap-1.5 rounded-[14px] border bg-[#f2f2f7] p-2 text-[11px] leading-snug text-black dark:bg-black dark:text-white";
const ROW = "overflow-hidden whitespace-nowrap bg-white px-[7px] py-1.5 dark:bg-[#1c1c1e]";
const SUB = "text-[#8e8e93]";
const TAP = "relative z-[1] rounded-lg font-bold outline outline-[2.5px] outline-offset-1 outline-primary";

function Rows({ rows, tap }: { rows: string[]; tap: string }) {
  return (
    <div className="flex flex-col overflow-hidden rounded-lg [&>*+*]:border-t [&>*+*]:border-[#e5e5ea] dark:[&>*+*]:border-[#38383a]">
      {rows.map((row) =>
        row === tap ? (
          <span key={row} className={cn(ROW, TAP, "flex justify-between")}>
            {row}
            {row === "View More" && <span className={SUB}>&rsaquo;</span>}
          </span>
        ) : (
          <span key={row} className={ROW}>
            {row}
          </span>
        ),
      )}
    </div>
  );
}

function Picture({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div role="img" aria-label={`Drawing: ${label}`} className="mt-3 flex justify-center gap-1 rounded-xl bg-muted p-2.5">
      {children}
    </div>
  );
}

function AddShortcutPicture() {
  return (
    <Picture label="the Shortcuts app's Add Shortcut screen, with Add Shortcut marked">
      <div className={cn(SCREEN, "max-w-[190px]")}>
        <span className="mx-auto mt-1 grid size-[46px] place-items-center rounded-xl bg-sticker text-sticker-foreground">
          <Gift className="size-[26px]" aria-hidden="true" />
        </span>
        <span className="text-center text-xs font-bold">Save to GiftsAF</span>
        <span className={cn(SUB, "-mt-1 text-center text-[10px]")}>Shortcut</span>
        <span className={cn(TAP, "whitespace-nowrap rounded-[10px] bg-[#007aff] py-[7px] text-center text-[11.5px] text-white dark:bg-[#0a84ff]")}>
          Add Shortcut
        </span>
        <span className="p-0.5 text-center text-[#007aff] dark:text-[#0a84ff]">Don&rsquo;t Add</span>
      </div>
    </Picture>
  );
}

function SharePicture() {
  return (
    <Picture label="the Share sheet with View More marked, then the longer list with Save to GiftsAF marked">
      <div className={SCREEN}>
        <span className="flex items-center gap-1.5 rounded-lg bg-white p-1.5 dark:bg-[#1c1c1e]">
          <span className="size-[22px] flex-none rounded-[5px] bg-[#d4d4d8]" />
          <span className="min-w-0">
            <span className="block text-[10px] font-semibold">Mug set, 4 pc</span>
            <span className={cn(SUB, "block text-[9px]")}>amazon.com</span>
          </span>
        </span>
        <span className="flex justify-around px-0.5">
          {[
            ["AirDrop", "bg-[#a1a1aa]"],
            ["Messages", "bg-[#34c759]"],
            ["Mail", "bg-[#0a84ff]"],
          ].map(([name, color]) => (
            <span key={name} className={cn(SUB, "flex flex-col items-center gap-0.5 text-[8.5px]")}>
              <span className={cn("size-5 rounded-[6px]", color)} />
              {name}
            </span>
          ))}
        </span>
        <Rows rows={["Copy", "Add Bookmark", "View More"]} tap="View More" />
      </div>
      <span className="flex-none self-center text-muted-foreground">
        <ChevronRight className="size-3" aria-hidden="true" />
      </span>
      <div className={SCREEN}>
        <span className={cn(SUB, "text-center text-[10px] font-semibold tracking-wide")}>MORE ACTIONS</span>
        <Rows rows={["Print", "Find on Page", "Save to GiftsAF", "Edit Actions…"]} tap="Save to GiftsAF" />
      </div>
    </Picture>
  );
}

function SafariPicture({ signedIn }: { signedIn: boolean }) {
  return (
    <Picture
      label={
        signedIn
          ? "Safari on giftsaf.com, with the shared gift added to My list"
          : "Safari on giftsaf.com, signed out, with the shared gift on a guest list"
      }
    >
      <div className={cn(SCREEN, "max-w-[220px]")}>
        <span className="whitespace-nowrap rounded-[9px] bg-white px-2 py-1 text-center dark:bg-[#1c1c1e]">giftsaf.com</span>
        <span className="flex flex-col gap-1 rounded-lg border border-[#e5e5ea] bg-background p-2 text-foreground dark:border-[#38383a]">
          <span className="flex items-center justify-between text-xs font-extrabold">
            {signedIn ? "My list" : "Guest list"}
            <span className="text-[9px] font-semibold text-muted-foreground">{signedIn ? "You" : "Not signed in"}</span>
          </span>
          <span className="flex items-center gap-1.5 rounded-md border px-1 py-1 text-[10px]">
            <span className="size-5 flex-none rounded bg-muted" />
            Mug set, 4 pc
            <span className={cn("ml-auto whitespace-nowrap text-[9px] font-bold", signedIn ? "text-success" : "text-warning")}>
              {signedIn ? "Added" : "Guest"}
            </span>
          </span>
        </span>
      </div>
    </Picture>
  );
}

function Step({ n, title, children }: { n: number; title: string; children: ReactNode }) {
  return (
    <li>
      <div className="flex items-start gap-3">
        <span
          aria-hidden="true"
          className="mt-px grid size-7 flex-none place-items-center rounded-full bg-sticker text-[15px] font-extrabold text-sticker-foreground"
        >
          {n}
        </span>
        <div className="min-w-0 flex-1">
          <h2 className="text-[17px] font-semibold leading-snug">{title}</h2>
        </div>
      </div>
      {children}
    </li>
  );
}

function GetButton({ url }: { url: string }) {
  return (
    <Button asChild className="w-full">
      <a href={url} rel="noopener noreferrer">
        <Gift aria-hidden="true" />
        Get the shortcut
      </a>
    </Button>
  );
}

const BACK = "inline-flex min-h-11 items-center text-muted-foreground underline underline-offset-[3px] hover:text-foreground";

/**
 * How to install and use the "Save to GiftsAF" iPhone Shortcut: get it, share a
 * product through it, and stay signed in to giftsaf.com in Safari, which is
 * where the Shortcut opens. `url` is the iCloud link (app_settings
 * iphone_shortcut_url); `signedIn` says whether this browser is signed in,
 * which is the browser the Shortcut will use.
 */
export function ShortcutHowTo({ url, signedIn }: { url: string; signedIn: boolean }) {
  const signIn = withNext("/auth/login", SHORTCUT_HOW_TO_PATH);
  const signUp = withNext("/auth/sign-up", SHORTCUT_HOW_TO_PATH);
  return (
    <main className="mx-auto flex w-full max-w-2xl flex-col gap-6 px-4 pb-10 pt-4 text-[15px] leading-relaxed sm:px-8 sm:pt-6">
      <Link href="/lists" className={cn(BACK, "-my-3 self-start text-sm")}>
        &larr; Back to My list
      </Link>
      <div className="flex flex-col gap-1.5">
        <h1 className="text-[28px] font-extrabold leading-tight tracking-tight">Save gifts from any app</h1>
        <p className="text-muted-foreground">
          Share a product from Safari, Amazon or any store app, and it goes straight onto My list.
        </p>
      </div>
      <div className="flex flex-col gap-2">
        <GetButton url={url} />
        <p className="text-center text-[13px] text-muted-foreground">Free. Opens Apple&rsquo;s Shortcuts app. iOS 17 or later.</p>
      </div>

      <ol aria-label="Steps" className="flex flex-col gap-7">
        <Step n={1} title="Add it to your iPhone">
          <p className="ml-10 mt-1">
            Tap <b>Get the shortcut</b>, then <b>Add Shortcut</b> in the Shortcuts app.
          </p>
          <AddShortcutPicture />
        </Step>
        <Step n={2} title="Share a product to GiftsAF">
          <p className="ml-10 mt-1">
            In Safari, the Amazon app or any store app, tap <b>Share</b> &rarr; <b>View More</b> &rarr; <b>Save to GiftsAF</b>.
          </p>
          <SharePicture />
          <p className="mt-2.5 text-[13px] text-muted-foreground">
            <b className="font-semibold text-foreground">Tip:</b> tap <b className="font-semibold text-foreground">Edit Actions</b> at
            the bottom of that list and add <b className="font-semibold text-foreground">Save to GiftsAF</b> to your favorites. It
            then shows in the top rows, no View More needed.
          </p>
        </Step>
        <Step n={3} title="Stay signed in to GiftsAF in Safari">
          <p className="ml-10 mt-1">
            The shortcut opens giftsaf.com in Safari. If you&rsquo;re signed out there, gifts land on a guest list instead of yours.
          </p>
          <SafariPicture signedIn={signedIn} />
          <SafariSignInNote>
            {signedIn ? (
              <p className="mt-2.5 flex items-start gap-2 text-sm text-success">
                <CircleCheck className="mt-0.5 size-[18px] flex-none" aria-hidden="true" />
                You&rsquo;re signed in here, so you&rsquo;re set.
              </p>
            ) : (
              <div className="mt-3 flex flex-col gap-2.5 rounded-xl border p-3">
                <p className="text-sm">You&rsquo;re not signed in on this browser. Sign in so shared gifts go on your list.</p>
                <div className="flex flex-wrap gap-2">
                  <Button asChild variant="outline" size="sm">
                    <Link href={signIn}>Sign in</Link>
                  </Button>
                  <Button asChild variant="outline" size="sm">
                    <Link href={signUp}>Create a list</Link>
                  </Button>
                </div>
              </div>
            )}
          </SafariSignInNote>
        </Step>
      </ol>

      <GetButton url={url} />
      <Link href="/lists" className={cn(BACK, "-mt-3 self-center text-[13px]")}>
        Back to My list
      </Link>
    </main>
  );
}
