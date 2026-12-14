import { describe, expect, it, vi } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

const { fonts } = vi.hoisted(() => ({ fonts: [] as unknown[][] }));
vi.mock("next/font/google", () => {
  const font = (name: string) => (opts: { variable: string }) => (fonts.push([name, opts]), { variable: `v${opts.variable}` });
  return { Instrument_Serif: font("Instrument_Serif"), IBM_Plex_Sans: font("IBM_Plex_Sans"), IBM_Plex_Mono: font("IBM_Plex_Mono") };
});
vi.mock("@vercel/analytics/next", () => ({ Analytics: () => createElement("i", { id: "analytics" }) }));
vi.mock("@/components/pwa", () => ({ PwaRuntime: () => createElement("i", { id: "pwa" }) }));
vi.mock("../app/globals.css", () => ({}));

import RootLayout, { metadata, viewport } from "../app/layout";
import { brand } from "../lib/brand";

describe("root layout", () => {
  it("loads the three fonts with these options", () => {
    expect(fonts).toEqual([
      ["Instrument_Serif", { weight: "400", style: ["normal", "italic"], subsets: ["latin"], variable: "--font-instrument" }],
      ["IBM_Plex_Sans", { weight: ["400", "500", "600"], subsets: ["latin"], variable: "--font-plex-sans" }],
      ["IBM_Plex_Mono", { weight: ["400", "500"], subsets: ["latin"], variable: "--font-plex-mono" }],
    ]);
  });

  it("keeps metadata and viewport", () => {
    expect(metadata).toMatchInlineSnapshot(`
      {
        "appleWebApp": {
          "capable": true,
          "statusBarStyle": "default",
          "title": "Slipnote",
        },
        "description": "Instagram comments, DMs and stories answered for you, on your own accounts.",
        "icons": {
          "apple": "/apple-touch-icon.png",
          "icon": [
            {
              "sizes": "192x192",
              "type": "image/png",
              "url": "/icon-192.png",
            },
            {
              "sizes": "512x512",
              "type": "image/png",
              "url": "/icon-512.png",
            },
          ],
        },
        "keywords": [
          "instagram automation",
          "comment to DM",
          "instagram private replies",
          "social commerce",
          "manychat alternative",
        ],
        "manifest": "/manifest.webmanifest",
        "title": "Slipnote",
      }
    `);
    expect(viewport).toEqual({ themeColor: brand.paper, width: "device-width", initialScale: 1, viewportFit: "cover" });
  });

  it("renders the same document", () => {
    expect(renderToStaticMarkup(RootLayout({ children: createElement("main", null, "page") }))).toBe(
      `<html lang="en" class="h-full v--font-instrument v--font-plex-sans v--font-plex-mono"><head><script>addEventListener('beforeinstallprompt',function(e){e.preventDefault();window.__slipnoteInstall=e;dispatchEvent(new Event('slipnote-install'))})</script></head><body class="min-h-full bg-background text-foreground font-sans antialiased" style="padding-bottom:env(safe-area-inset-bottom)"><main>page</main><i id="pwa"></i><i id="analytics"></i></body></html>`
    );
  });
});
