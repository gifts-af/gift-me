"use client";

import { useId, useState } from "react";
import { CATEGORY_GROUPS, type FactCategory } from "@gifts-af/core";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { NativeSelect } from "@/components/ui/native-select";
import { useHydrated } from "@/lib/use-hydrated";
import type { SaveResult } from "@/modules/concierge";

// "Add something" at the top of What we know: the buyer's own words and a kind, saved as a fact
// "You told us". The words live in state, not the form: React clears a form after its action, and
// refused words must stay put. The kind starts on Interests: most of what people add is
// something the person likes. On a kind's own page the box adds to that kind, with no picker.

type Action = (previous: null, formData: FormData) => Promise<SaveResult>;

const FIRST_KIND: FactCategory = "interest";

// The box's example follows the kind picked, so it never invites a size saved as an interest.
// No health, diet or other sensitive examples: those are refused (C-8).
const EXAMPLES: Record<FactCategory, string> = {
  interest: "Loves pottery, cold brew…",
  wants: "A new rain jacket, concert tickets…",
  loved: "The cookbook from last Christmas…",
  size: "Size M tops, shoe size 9…",
  brand: "Patagonia, Le Creuset…",
  style: "Minimal, earthy colors…",
  owns: "A stand mixer, an e-reader…",
  dislike: "Scented candles, novelty socks…",
  avoid: "Anything with glitter, more mugs…",
  constraint: "Small apartment, no room for big things…",
  life: "Spouse, 2 kids, a yellow Lab…",
};

// A kind's own page names its box for that kind.
const ADD_TO: Record<FactCategory, string> = {
  interest: "Add an interest",
  wants: "Add something they want",
  loved: "Add a gift they loved",
  size: "Add a size",
  brand: "Add a brand",
  style: "Add a style",
  owns: "Add something they have",
  dislike: "Add a dislike",
  avoid: "Add something to avoid",
  constraint: "Add a need",
  life: "Add something about their life",
};

export function AddFact({
  personId,
  action,
  hasAccess,
  kind,
}: {
  personId: string;
  /** `addFactAction` */
  action: Action;
  /** Without concierge access, facts wait for the concierge; a line says so. */
  hasAccess: boolean;
  /** On a kind's own page: adds to that kind, with no kind picker. */
  kind?: FactCategory;
}) {
  const id = useId();
  const hydrated = useHydrated();
  const [value, setValue] = useState("");
  const [category, setCategory] = useState<FactCategory>(kind ?? FIRST_KIND);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [added, setAdded] = useState(false);

  async function add(event: React.FormEvent) {
    event.preventDefault();
    if (busy) return;
    setAdded(false);
    if (!value.trim()) {
      setError("Type something first.");
      return;
    }
    setBusy(true);
    setError(null);
    const form = new FormData();
    form.set("personId", personId);
    form.set("value", value);
    form.set("category", category);
    let result: SaveResult;
    try {
      result = await action(null, form);
    } catch {
      result = { ok: false, error: "That didn't save. Try again." };
    }
    setBusy(false);
    if (!result.ok) {
      setError(result.error);
      return;
    }
    setValue("");
    setCategory(kind ?? FIRST_KIND);
    setAdded(true);
  }

  const words = (
    <Input
      id={`${id}-value`}
      className={kind ? "min-w-0 flex-1" : undefined}
      value={value}
      placeholder={EXAMPLES[category]}
      onChange={(e) => {
        setValue(e.target.value);
        setAdded(false);
      }}
      aria-invalid={error ? true : undefined}
    />
  );
  const submit = (
    <Button type="submit" disabled={busy || !hydrated}>
      Add
    </Button>
  );

  return (
    <form onSubmit={(e) => void add(e)} className="flex flex-col gap-3 rounded-xl border border-border p-4">
      {kind ? (
        <div className="flex flex-col gap-1.5">
          <Label htmlFor={`${id}-value`}>{ADD_TO[kind]}</Label>
          <div className="flex gap-2">
            {words}
            {submit}
          </div>
        </div>
      ) : (
        <>
          <div className="flex flex-col gap-1.5">
            <Label htmlFor={`${id}-value`}>Add something</Label>
            {words}
          </div>
          <div className="flex items-end gap-2">
            <div className="flex min-w-0 flex-1 flex-col gap-1.5">
              <Label htmlFor={`${id}-category`}>Type</Label>
              <NativeSelect id={`${id}-category`} value={category} onChange={(e) => setCategory(e.target.value as FactCategory)}>
                {CATEGORY_GROUPS.map((g) => (
                  <option key={g.category} value={g.category}>
                    {g.label}
                  </option>
                ))}
              </NativeSelect>
            </div>
            {submit}
          </div>
        </>
      )}
      {error && (
        <p role="alert" className="text-[13px] text-destructive">
          {error}
        </p>
      )}
      <p role="status" className="text-[13px] text-success">
        {added ? "Added" : ""}
      </p>
      {!hasAccess && (
        <p className="text-[13px] text-muted-foreground">
          Saved for when your concierge opens. We&apos;ll use it for gift ideas.
        </p>
      )}
    </form>
  );
}
