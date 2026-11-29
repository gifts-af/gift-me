import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@gifts-af/core";

/**
 * Whether this person may use the concierge. A failed check throws, so nobody is let in, or turned away, on a guess.
 */
export async function hasConciergeAccess(db: SupabaseClient<Database>, userId: string): Promise<boolean> {
  const { data, error } = await db.schema("concierge").rpc("has_concierge_access", { p_user_id: userId });
  if (error) throw new Error(`Checking concierge access failed: ${error.message}`);
  return data === true;
}

/**
 * The signed-in person's access, for the pages and Settings. Read through has_concierge_access,
 * which works it out (the concierge open to everyone, the account's flag, or a saved card), so
 * the pages agree with the database and its off switch. Pass the signed-in user's own id: the
 * function answers a signed-in client only about itself.
 */
export async function getAccessState(db: SupabaseClient<Database>, userId: string): Promise<{ access: boolean }> {
  return { access: await hasConciergeAccess(db, userId) };
}
