import { appIcon } from "@/lib/app-icon";

// The app icon at a path ending in .png, for Stripe's card page: Stripe fetches the icon itself
// and refuses a URL without an image extension, which /apple-icon doesn't have.
export async function GET() {
  return appIcon(180);
}
