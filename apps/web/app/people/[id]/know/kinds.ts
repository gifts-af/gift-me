import { CATEGORY_GROUPS, type FactCategory } from "@gifts-af/core";

// The kinds on What we know, as they appear in its addresses (/people/[id]/know/[kind]): each fact
// kind, plus the turned-off facts. A plain module, so server and client pages share it.

export type Kind = FactCategory | "off";

export const TURNED_OFF = "Turned off";

/** The kind's label, or null for an address that isn't a kind. */
export function kindLabel(kind: string): string | null {
  if (kind === "off") return TURNED_OFF;
  return CATEGORY_GROUPS.find((g) => g.category === kind)?.label ?? null;
}
