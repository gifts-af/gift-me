import type { MetadataRoute } from "next";
import { siteUrl } from "@/lib/site-url";

// The pages a signed-out visitor can open (lib/supabase/proxy.ts > isPublicPath). Shared lists
// aren't listed: each is for whoever has its link.
const PUBLIC_PAGES = ["/", "/tour", "/terms", "/privacy", "/feedback"];

export default function sitemap(): MetadataRoute.Sitemap {
  const site = siteUrl();
  return PUBLIC_PAGES.map((path) => ({ url: `${site}${path}` }));
}
