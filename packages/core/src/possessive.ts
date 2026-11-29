/**
 * A name's possessive: "Kyle's", but "Kyle Hayes'" for a name ending in s,
 * the style the owner chose for every screen and email.
 */
export function possessive(name: string): string {
  const trimmed = name.trimEnd();
  return /s$/i.test(trimmed) ? `${trimmed}'` : `${trimmed}'s`;
}
