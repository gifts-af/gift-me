"use client";

import { useEffect, useState, useTransition, type ReactNode } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Check } from "lucide-react";
import { IDEA_RUN_OFF, ideaRunNotice } from "@gifts-af/core";
import { IdeaPhoto } from "@/components/idea-photo";
import { shortDate } from "@/lib/occasion-format";
import { storeLabel } from "@/lib/store-label";
import { Button } from "@/components/ui/button";
import { useListBuySlot, type ListBuySlot } from "@/lib/list-buy-slot";
import type { IdeaRunOffer, OnDemandRun, ShownIdea } from "@/modules/concierge";
import { money } from "../money";
import { IDEA_MESSAGES, NO_FACTS } from "./messages";

// A person's Gift ideas screen (ALL-27): the Suggest button with its money notice beside it
// (design/ui.md > Money notice), then the ideas from the last run, each with Save (ALL-128),
// which copies it into the person's saved gifts so the next run doesn't lose it. When the page
// wraps it in the Buy sheet (app/_buy/sheet.tsx), a list gift or AI idea the sheet names also shows Buy, a
// button whose tap checks a price (T80), and the sheet's Buy page shows in place of the screen.
// A run goes on in the background once started, so the buyer can leave: while the person's last
// run is going on, the screen says so and checks back every idea_run_poll_ms until it ends.

/** `ok: true`: a run started and goes on in the background. */
type Result = { ok: true } | { ok: false; error: string };
type SaveResult = { ok: true } | { ok: false; error: string };

/** Save on one idea, or "Saved" once that product is in the person's saved gifts. */
function SaveIdea({
  personId,
  idea,
  saved,
  saveAction,
}: {
  personId: string;
  idea: ShownIdea;
  saved: boolean;
  saveAction: (personId: string, ideaId: string) => Promise<SaveResult>;
}) {
  const [pending, startTransition] = useTransition();
  const [done, setDone] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (saved || done) {
    return (
      <span className="flex flex-none items-center gap-1 text-[13px] font-semibold text-muted-foreground">
        <Check className="size-4" aria-hidden />
        Saved
      </span>
    );
  }

  function save() {
    if (pending) return;
    setError(null);
    startTransition(async () => {
      let result: SaveResult;
      try {
        result = await saveAction(personId, idea.id);
      } catch {
        // The same words as the server's TRY_AGAIN (modules/concierge/people/service.ts).
        result = { ok: false, error: "That couldn't be saved. Try again." };
      }
      if (result.ok) setDone(true);
      else setError(result.error);
    });
  }

  return (
    <div className="flex flex-none flex-col items-end gap-1">
      <Button type="button" variant="outline" size="sm" disabled={pending} onClick={save} aria-label={`Save ${idea.title}`}>
        Save
      </Button>
      {error && (
        <p role="alert" className="max-w-48 text-right text-[13px] text-destructive">
          {error}
        </p>
      )}
    </div>
  );
}

/**
 * Buy on an idea the Buy sheet names, or "Ordered" once it's on one of the buyer's orders. A list
 * gift is named by its list gift id (the list buy), an AI idea by its own (the direct buy).
 */
function BuyIdea({ idea, buy }: { idea: ShownIdea; buy: ListBuySlot | null }) {
  const id = idea.source === "list" ? idea.listItemId : idea.id;
  if (!buy || id === null) return null;
  if (buy.ordered.includes(id)) {
    return (
      <span className="flex flex-none items-center gap-1 text-[13px] font-semibold text-success">
        <Check className="size-4" aria-hidden />
        Ordered
      </span>
    );
  }
  if (!buy.ids.includes(id)) return null;
  const busy = buy.pendingId === id;
  return (
    <Button
      type="button"
      size="sm"
      // As wide as Save under it.
      className="self-stretch"
      onClick={() => buy.onBuy(id)}
      disabled={buy.pendingId !== null}
      aria-busy={busy}
      aria-label={`Buy ${idea.title}`}
    >
      {busy ? "Checking…" : "Buy"}
    </Button>
  );
}

export function IdeasScreen({
  personId,
  personName,
  offer,
  ideas,
  action,
  savedProductIds,
  saveAction,
  addCard,
  header,
  run,
  pollMs,
}: {
  /** The person's last on-demand run (onDemandRun): going on, or how it ended. */
  run: OnDemandRun;
  /** idea_run_poll_ms: how often to check back while it runs. */
  pollMs: number;
  /** The page's back link and title, hidden with the rest while the Buy page shows. */
  header?: ReactNode;
  /** The Add a card prompt, shown in place of "not on your account" when a card would turn ideas on. */
  addCard?: React.ReactNode;
  personId: string;
  personName: string;
  /** What a run costs, from settings, when the buyer can run one; otherwise why not. */
  offer: IdeaRunOffer;
  ideas: ShownIdea[];
  /** `suggestIdeasAction` */
  action: (personId: string) => Promise<Result>;
  /** Products already in the person's saved gifts. */
  savedProductIds: string[];
  /** `saveIdeaAction` */
  saveAction: (personId: string, ideaId: string) => Promise<SaveResult>;
}) {
  const saved = new Set(savedProductIds);
  // Buy, when the page offers it (lib/list-buy-slot.tsx).
  const buy = useListBuySlot();
  const overlay = buy?.overlay ?? null;
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const router = useRouter();
  const running = run?.running === true;
  // How the last run ended, when the buyer comes back to it; a tap's own answer wins.
  const ended = offer.kind === "ready" && run && !run.running && run.outcome !== "saved" ? IDEA_MESSAGES[run.outcome] : null;
  const shownError = pending || running ? null : (error ?? ended);

  // Only while the screen shows the run: not under the Buy page, nor without the button.
  const polling = running && offer.kind === "ready" && !overlay;
  useEffect(() => {
    if (!polling) return;
    const timer = setInterval(() => router.refresh(), pollMs);
    return () => clearInterval(timer);
  }, [polling, pollMs, router]);

  function suggest() {
    setError(null);
    startTransition(async () => {
      let result: Result;
      try {
        result = await action(personId);
      } catch {
        result = { ok: false, error: "Couldn't get ideas. Try again." };
      }
      if (!result.ok) setError(result.error);
    });
  }

  return (
    <>
      {overlay}
      {/* Kept mounted under the Buy page, so the screen comes back as it was. */}
      <div hidden={!!overlay} className={overlay ? undefined : "contents"}>
        {header}
        {buy?.notice}
        {offer.kind === "ready" ? (
          <div className="flex flex-col gap-2">
            <Button type="button" className="self-start" disabled={pending || running} onClick={suggest}>
              {`Suggest ideas for ${personName}`}
            </Button>
            <p role="note" className="rounded-md bg-warning-soft px-2.5 py-1.5 text-[13px] text-warning">
              {ideaRunNotice(offer.estimateCents, offer.maxCents)}
            </p>
            {(pending || running) && (
              <p role="status" className="text-[13px] text-muted-foreground">
                {`Finding ideas for ${personName}. This can take a minute or two. You can leave this page; they'll be here when you come back.`}
              </p>
            )}
          </div>
        ) : offer.kind === "not_paid" && addCard ? (
          addCard
        ) : (
          <p className="text-[13px] text-muted-foreground">{offer.kind === "off" ? IDEA_MESSAGES.off : IDEA_RUN_OFF}</p>
        )}

        {shownError && (
          <p role="alert" className="text-[13px] text-destructive">
            {shownError}
            {shownError === NO_FACTS && (
              <>
                {" "}
                <Link href={`/people/${personId}/know`} className="font-semibold underline">
                  Add something
                </Link>
              </>
            )}
          </p>
        )}

        {ideas.length > 0 ? (
          <ul className="divide-y divide-border rounded-xl border border-border" aria-label="Gift ideas">
            {ideas.map((idea) => {
              const store = storeLabel(idea.retailer);
              return (
                <li key={idea.id} className="flex items-start gap-3 px-4 py-3" data-retailer-product-id={idea.retailerProductId ?? undefined}>
                  <IdeaPhoto url={idea.imageUrl} title={idea.title} />
                  <div className="flex min-w-0 flex-1 flex-col gap-1">
                  <div className="flex items-start justify-between gap-3">
                    {idea.productUrl ? (
                      <a href={idea.productUrl} target="_blank" rel="noreferrer" className="text-[15px] font-semibold [overflow-wrap:anywhere]">
                        {idea.title}
                      </a>
                    ) : (
                      <span className="text-[15px] font-semibold [overflow-wrap:anywhere]">{idea.title}</span>
                    )}
                    <div className="flex flex-none flex-col items-end gap-1.5">
                      <BuyIdea idea={idea} buy={buy} />
                      {idea.retailerProductId && (
                        <SaveIdea personId={personId} idea={idea} saved={saved.has(idea.retailerProductId)} saveAction={saveAction} />
                      )}
                    </div>
                  </div>
                  {idea.overBudget && (
                    <span className="self-start rounded-md bg-warning-soft px-2 py-0.5 text-xs font-semibold text-warning">Over budget</span>
                  )}
                  <p className="text-[13px] text-muted-foreground">
                    {store ? `${money(idea.priceCents)} · ${store}` : money(idea.priceCents)}
                  </p>
                  <p className="text-[13px] text-muted-foreground">{`About ${money(idea.totalCents)} with shipping, tax and fee`}</p>
                  {idea.arriveBy && (
                    <p className="text-[13px] text-muted-foreground">Arrives by {shortDate(idea.arriveBy)}{idea.orderedOn && ` if ordered ${shortDate(idea.orderedOn)}`}</p>
                  )}
                  {idea.reason && <p className="text-[15px]">{idea.reason}</p>}
                  </div>
                </li>
              );
            })}
          </ul>
        ) : running ? null : (
          <p className="text-[15px] text-muted-foreground">No ideas yet.</p>
        )}
      </div>
    </>
  );
}
