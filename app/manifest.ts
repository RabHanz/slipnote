import type { MetadataRoute } from "next";
import { brand } from "@/lib/brand";

// Installable on Android and desktop through the install prompt, and on iOS
// via Share -> "Add to Home Screen". Icons come from scripts/build-icons.ts.
export default function manifest(): MetadataRoute.Manifest {
  return {
    id: "/overview",
    name: brand.name,
    short_name: brand.name,
    description: "Instagram comment-to-DM automation",
    start_url: "/overview",
    scope: "/",
    display: "standalone",
    background_color: brand.paper,
    theme_color: brand.paper,
    icons: [
      { src: "/icon-192.png", sizes: "192x192", type: "image/png", purpose: "any" },
      { src: "/icon-512.png", sizes: "512x512", type: "image/png", purpose: "any" },
      { src: "/icon-maskable-192.png", sizes: "192x192", type: "image/png", purpose: "maskable" },
      { src: "/icon-maskable-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
    ],
    shortcuts: [
      { name: "Needs you", url: "/settings/agents", icons: [{ src: "/icon-192.png", sizes: "192x192" }] },
      { name: "New keyword", url: "/campaigns/new", icons: [{ src: "/icon-192.png", sizes: "192x192" }] },
    ],
    share_target: {
      action: "/share",
      method: "GET",
      params: { title: "title", text: "text", url: "url" },
    },
  } as MetadataRoute.Manifest;
}
