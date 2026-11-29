import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";

// The old request form's address, still in emails and bookmarks. It asks for
// nothing now: someone signed in goes to Give, a visitor to sign-up and then Give.
export async function GET(request: Request) {
  const supabase = await createClient();
  const { data, error } = await supabase.auth.getClaims();
  const signedIn = !error && Boolean(data?.claims?.sub);
  const target = signedIn ? new URL("/give", request.url) : new URL("/auth/sign-up?next=/give", request.url);
  return NextResponse.redirect(target);
}
