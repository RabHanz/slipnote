/*
 * Slipnote service worker.
 *  - Hashed build assets (/_next/static) and icons: cache first; their names change with every build.
 *  - Pages: always from the network. Signed-in pages hold private data, so they are never written
 *    to disk; with no network the offline page is shown instead.
 *  - /api, /mcp, /oauth and everything else: never touched, never cached.
 *  - Push: shows the notice and opens its page when tapped.
 * Bump VERSION when this file or the offline page changes; the app then offers "Reload".
 */
const VERSION = "2026-12-02.1";
const SHELL = `slipnote-shell-${VERSION}`;
const ASSETS = "slipnote-assets";
const OFFLINE = "/offline";
const PRECACHE = [OFFLINE, "/icon-192.png", "/icon-512.png", "/slipnote-mark.svg", "/manifest.webmanifest"];

self.addEventListener("install", (event) => {
  event.waitUntil(
    (async () => {
      const shell = await caches.open(SHELL);
      await shell.addAll(PRECACHE);
      // The offline page needs its own scripts, styles and fonts to render with no network.
      const html = await (await shell.match(OFFLINE)).text();
      const assets = [...new Set(html.match(/\/_next\/static\/[^"'\s)\\]+/g) || [])];
      await (await caches.open(ASSETS)).addAll(assets);
    })()
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => k.startsWith("slipnote-shell-") && k !== SHELL).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener("message", (event) => {
  if (event.data?.type === "SKIP_WAITING") self.skipWaiting();
});

const NEVER = /^\/(api|mcp|oauth|\.well-known|r|m)(\/|$)/;

self.addEventListener("fetch", (event) => {
  const req = event.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin || NEVER.test(url.pathname)) return;

  if (url.pathname.startsWith("/_next/static/") || /\.(png|svg|woff2?)$/.test(url.pathname)) {
    event.respondWith(
      caches.open(ASSETS).then(async (cache) => {
        const hit = await cache.match(req);
        if (hit) return hit;
        const res = await fetch(req);
        if (res.ok) cache.put(req, res.clone());
        return res;
      })
    );
    return;
  }

  if (req.mode === "navigate") {
    event.respondWith(fetch(req).catch(() => caches.match(OFFLINE, { cacheName: SHELL })));
  }
});

self.addEventListener("push", (event) => {
  let n = { title: "Slipnote", body: "Something needs you.", url: "/overview", tag: "slipnote" };
  try {
    n = { ...n, ...event.data.json() };
  } catch {}
  event.waitUntil(
    self.registration.showNotification(n.title, {
      body: n.body,
      tag: n.tag,
      icon: "/icon-192.png",
      badge: "/icon-maskable-192.png",
      data: { url: n.url },
    })
  );
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const target = new URL(event.notification.data?.url || "/overview", self.location.origin).href;
  event.waitUntil(
    self.clients.matchAll({ type: "window", includeUncontrolled: true }).then((wins) => {
      const open = wins.find((w) => w.url.startsWith(self.location.origin));
      if (open) return open.navigate(target).then((w) => (w || open).focus());
      return self.clients.openWindow(target);
    })
  );
});
