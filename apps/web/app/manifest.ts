import type { MetadataRoute } from "next";
import { APP_NAME, APP_TAGLINE } from "@/lib/brand";

// Makes the site installable to the home screen (ALL-20). No service worker:
// browsers no longer need one to install, and push (ALL-40) would add it.
export default function manifest(): MetadataRoute.Manifest {
  return {
    name: APP_NAME,
    short_name: APP_NAME,
    description: APP_TAGLINE,
    start_url: "/",
    scope: "/",
    display: "standalone",
    background_color: "#ffffff",
    theme_color: "#ffffff",
    icons: [
      { src: "/pwa-icon/192", sizes: "192x192", type: "image/png", purpose: "any" },
      { src: "/pwa-icon/512", sizes: "512x512", type: "image/png", purpose: "any" },
      { src: "/pwa-icon/512", sizes: "512x512", type: "image/png", purpose: "maskable" },
    ],
    // Puts GiftsAF in Android's Share menu once it's on the home screen: a
    // product shared from a store app or browser opens My list with its link
    // looked up (share-in.ts reads these and takes them out of the address).
    share_target: {
      action: "/lists",
      method: "GET",
      params: { title: "title", text: "text", url: "url" },
    },
  };
}
