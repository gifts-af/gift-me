import Link from "next/link";
import { ChevronRight } from "lucide-react";
import { CATEGORY_GROUPS } from "@gifts-af/core";
import { ExtensionLink } from "@/components/extension-link";
import type { Knowledge } from "../what-we-know";
import { TURNED_OFF } from "./kinds";

// What we know's summary (T71): one row for every kind, in the kinds' order, each previewing its
// first few facts with a count and opening that kind's page. Turned off gets a row only when
// something is off. Same row look as the person page.

// A display limit, not a business number: the row cuts the preview to one line anyway, and a screen
// reader shouldn't read out every fact.
const PREVIEW = 5;

export function KnowSummary({
  base,
  name,
  knowledge,
  hasAccess,
}: {
  /** The person's page, e.g. /people/<id>. */
  base: string;
  name: string;
  knowledge: Knowledge;
  /** To the concierge, which is what learns from captures. */
  hasAccess: boolean;
}) {
  const known = knowledge.groups.some((g) => g.facts.length > 0);
  return (
    <>
      {!known && (
        <p className="text-[15px] text-muted-foreground">
          Nothing yet. Add something above, or capture a page about {name} with <ExtensionLink>the extension</ExtensionLink>
          {hasAccess && " and we'll learn from it"}.
        </p>
      )}
      <ul aria-label="Kinds" className="divide-y divide-border rounded-xl border border-border">
        {CATEGORY_GROUPS.map((g) => {
          const facts = knowledge.groups.find((k) => k.category === g.category)?.facts ?? [];
          return (
            <KindRow
              key={g.category}
              href={`${base}/know/${g.category}`}
              label={g.label}
              preview={facts.length > 0 ? facts.slice(0, PREVIEW).map((f) => f.value).join(", ") : null}
              count={facts.length}
            />
          );
        })}
        {knowledge.off.length > 0 && (
          <KindRow href={`${base}/know/off`} label={TURNED_OFF} preview="Hidden from ideas" count={knowledge.off.length} />
        )}
      </ul>
    </>
  );
}

/** A null preview is an empty kind: "Nothing yet", whose 0 isn't read out twice. */
function KindRow({ href, label, preview, count }: { href: string; label: string; preview: string | null; count: number }) {
  return (
    <li>
      {/* Named in one phrase: the spans alone run together for a screen reader. */}
      <Link
        href={href}
        aria-label={`${label}: ${preview ?? "Nothing yet"}${preview === null ? "" : `, ${count} ${count === 1 ? "fact" : "facts"}`}`}
        className="flex min-h-12 items-center gap-3 px-4 py-2"
      >
        <span data-testid="kind" className="w-24 flex-none text-[15px] font-semibold">
          {label}
        </span>
        <span className="min-w-0 flex-1 truncate text-[14px] text-muted-foreground">{preview ?? "Nothing yet"}</span>
        <span data-testid="count" className="flex-none text-[14px] text-muted-foreground">
          {count}
        </span>
        <ChevronRight className="size-5 flex-none text-muted-foreground" aria-hidden="true" />
      </Link>
    </li>
  );
}
