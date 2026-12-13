"use client";

/**
 * The installable-app layer, client side: registers the service worker and
 * offers a reload when a new one is waiting; catches the browser's install
 * prompt; signs this device up for notifications (Web Push in a browser, FCM in
 * the native app); and opens a notification's link when it is tapped in the app.
 */

import { useEffect, useState, useSyncExternalStore } from "react";
import { Capacitor } from "@capacitor/core";
import { PushNotifications } from "@capacitor/push-notifications";

type InstallEvent = Event & { prompt: () => Promise<void>; userChoice: Promise<{ outcome: string }> };

// A tiny store so the install button anywhere in the app sees the one captured prompt.
let deferred: InstallEvent | null = null;
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());
const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => listeners.delete(l);
};

export const isNative = () => Capacitor.isNativePlatform();

export function useInstallPrompt() {
  const event = useSyncExternalStore(subscribe, () => deferred, () => null);
  return event
    ? async () => {
        await event.prompt();
        await event.userChoice;
        delete (window as { __slipnoteInstall?: InstallEvent }).__slipnoteInstall;
        deferred = null;
        emit();
      }
    : null;
}

function standalone() {
  return window.matchMedia("(display-mode: standalone)").matches || (navigator as { standalone?: boolean }).standalone === true;
}

function urlBase64ToUint8Array(base64: string) {
  const padded = (base64 + "=".repeat((4 - (base64.length % 4)) % 4)).replace(/-/g, "+").replace(/_/g, "/");
  return Uint8Array.from(atob(padded), (c) => c.charCodeAt(0));
}

async function saveDevice(body: unknown) {
  const res = await fetch("/api/notifications/devices", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  const p = await res.json().catch(() => null);
  if (!p?.success) throw new Error(p?.error ?? "Could not save this device");
}

function deviceLabel() {
  const ua = navigator.userAgent;
  const os = /iPhone|iPad/.test(ua) ? "iPhone" : /Android/.test(ua) ? "Android" : /Mac/.test(ua) ? "Mac" : /Windows/.test(ua) ? "Windows" : "Linux";
  const app = isNative() ? "Slipnote app" : /Edg\//.test(ua) ? "Edge" : /Firefox/.test(ua) ? "Firefox" : /Chrome/.test(ua) ? "Chrome" : "Safari";
  return `${app} on ${os}`;
}

/** Ask for permission and register this device. Returns a sentence for the UI. */
export async function enableNotificationsHere(vapidKey: string | null): Promise<string> {
  if (isNative()) {
    const perm = await PushNotifications.requestPermissions();
    if (perm.receive !== "granted") return "Notifications are off for Slipnote in this phone's settings.";
    const token = new Promise<string>((resolve, reject) => {
      void PushNotifications.addListener("registration", (t) => resolve(t.value));
      void PushNotifications.addListener("registrationError", (e) => reject(new Error(e.error)));
    });
    await PushNotifications.register();
    await saveDevice({ kind: "fcm", endpoint: await token, label: deviceLabel() });
    return "This phone will get notifications.";
  }
  if (!("serviceWorker" in navigator) || !("PushManager" in window)) {
    return /iPhone|iPad/.test(navigator.userAgent) && !standalone()
      ? "On iPhone, add Slipnote to your Home Screen first, then turn notifications on from there."
      : "This browser can't show notifications.";
  }
  if (!vapidKey) return "Notifications aren't set up on this server yet (no VAPID key).";
  const permission = await Notification.requestPermission();
  if (permission !== "granted") return "Notifications are blocked for this site. Allow them in the browser's site settings.";
  const reg = await navigator.serviceWorker.ready;
  const sub =
    (await reg.pushManager.getSubscription()) ??
    (await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: urlBase64ToUint8Array(vapidKey) }));
  const json = sub.toJSON();
  await saveDevice({ kind: "web", endpoint: json.endpoint, keys: json.keys, label: deviceLabel() });
  return "This browser will get notifications.";
}

/** Mounted once in the root layout. */
export function PwaRuntime() {
  const [waiting, setWaiting] = useState<ServiceWorker | null>(null);

  useEffect(() => {
    // The inline script in the root layout catches beforeinstallprompt, even when it fires before hydration.
    const onPrompt = () => {
      deferred = (window as { __slipnoteInstall?: InstallEvent }).__slipnoteInstall ?? null;
      emit();
    };
    onPrompt();
    window.addEventListener("slipnote-install", onPrompt);

    if (isNative()) {
      // A tapped notification carries the page to open.
      void PushNotifications.addListener("pushNotificationActionPerformed", (a) => {
        const url = (a.notification.data as { url?: string } | undefined)?.url;
        if (url?.startsWith("/")) window.location.assign(url);
      });
    } else if ("serviceWorker" in navigator && process.env.NODE_ENV === "production") {
      navigator.serviceWorker.register("/sw.js", { scope: "/" }).then((reg) => {
        const watch = (w: ServiceWorker | null) => {
          if (!w) return;
          const check = () => w.state === "installed" && navigator.serviceWorker.controller && setWaiting(w);
          check();
          w.addEventListener("statechange", check);
        };
        watch(reg.waiting ?? reg.installing);
        reg.addEventListener("updatefound", () => watch(reg.installing));
        // Look for a new version when the app comes back to the front.
        document.addEventListener("visibilitychange", () => document.visibilityState === "visible" && void reg.update());
      });
      let reloading = false;
      navigator.serviceWorker.addEventListener("controllerchange", () => {
        if (!reloading) window.location.reload();
        reloading = true;
      });
    }
    return () => window.removeEventListener("slipnote-install", onPrompt);
  }, []);

  if (!waiting) return null;
  return (
    <div
      role="status"
      className="fixed inset-x-4 bottom-[calc(4.5rem+env(safe-area-inset-bottom))] z-50 flex items-center gap-3 rounded border-2 border-foreground bg-surface px-4 py-3 shadow-lg lg:inset-x-auto lg:bottom-6 lg:right-6"
    >
      <p className="flex-1 text-sm">A new version of Slipnote is ready.</p>
      <button
        type="button"
        className="rounded bg-foreground px-3 py-1.5 text-sm font-semibold text-background"
        onClick={() => waiting.postMessage({ type: "SKIP_WAITING" })}
      >
        Reload
      </button>
    </div>
  );
}

/** "Install Slipnote": the browser's prompt where there is one, the Share-menu steps on iPhone. */
export function InstallCard() {
  const install = useInstallPrompt();
  const [state, setState] = useState<"hidden" | "prompt" | "ios">("hidden");

  useEffect(() => {
    let dismissed = false;
    try {
      dismissed = window.localStorage.getItem("slipnote:install-dismissed") === "1";
    } catch {}
    if (dismissed || isNative() || standalone()) return;
    const ios = /iPhone|iPad/.test(navigator.userAgent) && /Safari/.test(navigator.userAgent) && !/CriOS|FxiOS/.test(navigator.userAgent);
    /* eslint-disable-next-line react-hooks/set-state-in-effect -- reads the browser once after mount */
    setState(install ? "prompt" : ios ? "ios" : "hidden");
  }, [install]);

  if (state === "hidden") return null;
  const dismiss = () => {
    try {
      window.localStorage.setItem("slipnote:install-dismissed", "1");
    } catch {}
    setState("hidden");
  };
  return (
    <aside className="panel flex flex-col gap-3 rounded p-4 sm:flex-row sm:items-center">
      <div className="flex-1">
        <p className="text-sm font-semibold">Put Slipnote on your home screen</p>
        <p className="text-xs text-muted">
          {state === "ios"
            ? "Tap Share in Safari, then Add to Home Screen. It opens full screen and can notify you when something needs you."
            : "It opens in its own window and can notify you when an agent is waiting on you or a reply fails."}
        </p>
      </div>
      <div className="flex gap-2">
        {state === "prompt" && install && (
          <button type="button" className="rounded bg-accent px-4 py-2 text-sm font-semibold text-white hover:bg-accent-hover" onClick={() => void install()}>
            Install
          </button>
        )}
        <button type="button" className="rounded border border-border px-3 py-2 text-sm text-muted hover:text-foreground" onClick={dismiss}>
          Not now
        </button>
      </div>
    </aside>
  );
}
