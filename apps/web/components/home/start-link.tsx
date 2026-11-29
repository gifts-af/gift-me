import Link from "next/link";
import { Button } from "@/components/ui/button";

// The way into the app from the public pages. While the concierge is open it
// leads to sign-up and then Give; while it's closed, the list is all there is.
export function StartLink({ open, variant }: { open: boolean; variant: "default" | "secondary" }) {
  return (
    <Button asChild variant={variant}>
      <Link href={open ? "/auth/sign-up?next=/give" : "/auth/sign-up"}>{open ? "Get started free" : "Start a list free"}</Link>
    </Button>
  );
}
