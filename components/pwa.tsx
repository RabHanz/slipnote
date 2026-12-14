"use client";

/**
 * The installable-app layer, in the browser: it registers the service worker
 * and offers a reload when a new version is waiting, holds on to the browser's
 * install prompt, signs this device up for notifications (Web Push in a
 * browser, FCM in the native app), and opens a tapped notification's page in
 * the app.
 */

import { useEffect, useState, useSyncExternalStore } from "react";
import { Capacitor } from "@capacitor/core";
import { PushNotifications } from "@capacitor/push-notifications";
import { postJson } from "@/lib/post-json";

type InstallEvent = Event & { prompt: () => Promise<void>; userChoice: Promise<{ outcome: string }> };
/** The root layout's inline script parks the install event here, even if it fires before React starts. */
type WithParkedPrompt = { __slipnoteInstall?: InstallEvent };

const DISMISSED_KEY = "slipnote:install-dismissed";

// The captured install prompt, kept in one place so every install button sees the same one.
let installPrompt: InstallEvent | null = null;
const promptWatchers = new Set<() => void>();
const announcePrompt = () => promptWatchers.forEach((notify) => notify());
const watchPrompt = (notify: () => void) => {
  promptWatchers.add(notify);
  return () => promptWatchers.delete(notify);
};

export const isNative = () => Capacitor.isNativePlatform();

/** A function that shows the browser's install prompt, or null when the browser hasn't offered one. */
export function useInstallPrompt() {
  const prompt = useSyncExternalStore(watchPrompt, () => installPrompt, () => null);
  if (!prompt) return null;
  return async () => {
    await prompt.prompt();
    await prompt.userChoice;
    // A prompt can be shown only once.
    delete (window as WithParkedPrompt).__slipnoteInstall;
    installPrompt = null;
    announcePrompt();
  };
}

/** Running from the home screen rather than in a browser tab. */
function isInstalled() {
  return window.matchMedia("(display-mode: standalone)").matches || (navigator as { standalone?: boolean }).standalone === true;
}

const isIphone = () => /iPhone|iPad/.test(navigator.userAgent);

/** A VAPID public key (base64url) as the bytes PushManager wants. */
function keyBytes(base64url: string) {
  const base64 = base64url.replace(/-/g, "+").replace(/_/g, "/");
  const padded = base64 + "=".repeat((4 - (base64.length % 4)) % 4);
  return Uint8Array.from(atob(padded), (char) => char.charCodeAt(0));
}

/** How the device shows in Settings: "Chrome on Android", "Slipnote app on Android". */
function deviceLabel() {
  const ua = navigator.userAgent;
  const system = /iPhone|iPad/.test(ua) ? "iPhone" : /Android/.test(ua) ? "Android" : /Mac/.test(ua) ? "Mac" : /Windows/.test(ua) ? "Windows" : "Linux";
  // Edge says Chrome too, and Chrome says Safari, so the most specific name is tried first.
  const client = isNative() ? "Slipnote app" : /Edg\//.test(ua) ? "Edge" : /Firefox/.test(ua) ? "Firefox" : /Chrome/.test(ua) ? "Chrome" : "Safari";
  return `${client} on ${system}`;
}

async function saveDevice(device: Record<string, unknown>) {
  const reply = await postJson("/api/notifications/devices", { ...device, label: deviceLabel() });
  if (!reply?.success) throw new Error(reply?.error ?? "Could not save this device");
}

/** The native app: ask the phone, then save the FCM token it hands back. */
async function enableInApp(): Promise<string> {
  const permission = await PushNotifications.requestPermissions();
  if (permission.receive !== "granted") return "Notifications are off for Slipnote in this phone's settings.";
  // Listen before registering: the token arrives through these events.
  const token = new Promise<string>((resolve, reject) => {
    void PushNotifications.addListener("registration", ({ value }) => resolve(value));
    void PushNotifications.addListener("registrationError", ({ error }) => reject(new Error(error)));
  });
  await PushNotifications.register();
  await saveDevice({ kind: "fcm", endpoint: await token });
  return "This phone will get notifications.";
}

/** A browser: ask the person, subscribe with the server's key (or reuse the subscription it has), then save it. */
async function enableInBrowser(vapidKey: string | null): Promise<string> {
  if (!("serviceWorker" in navigator) || !("PushManager" in window)) {
    return isIphone() && !isInstalled()
      ? "On iPhone, add Slipnote to your Home Screen first, then turn notifications on from there."
      : "This browser can't show notifications.";
  }
  if (!vapidKey) return "Notifications aren't set up on this server yet (no VAPID key).";
  if ((await Notification.requestPermission()) !== "granted") {
    return "Notifications are blocked for this site. Allow them in the browser's site settings.";
  }
  const { pushManager } = await navigator.serviceWorker.ready;
  const subscription =
    (await pushManager.getSubscription()) ?? (await pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: keyBytes(vapidKey) }));
  const { endpoint, keys } = subscription.toJSON();
  await saveDevice({ kind: "web", endpoint, keys });
  return "This browser will get notifications.";
}

/** Ask for permission and register this device. Returns a sentence for the UI; throws when the device can't be saved. */
export async function enableNotificationsHere(vapidKey: string | null): Promise<string> {
  return isNative() ? enableInApp() : enableInBrowser(vapidKey);
}

/** Calls onReady with a new service worker once it is installed and waiting to take over from the running one. */
function watchForUpdate(registration: ServiceWorkerRegistration, onReady: (worker: ServiceWorker) => void) {
  const watch = (worker: ServiceWorker | null) => {
    if (!worker) return;
    // With no controller this is the first install, not an update: nothing to reload.
    const check = () => worker.state === "installed" && navigator.serviceWorker.controller && onReady(worker);
    check();
    worker.addEventListener("statechange", check);
  };
  watch(registration.waiting ?? registration.installing);
  registration.addEventListener("updatefound", () => watch(registration.installing));
  // Look for a new version when the app comes back to the front.
  document.addEventListener("visibilitychange", () => document.visibilityState === "visible" && void registration.update());
}

/** Mounted once, in the root layout. */
export function PwaRuntime() {
  const [waitingWorker, setWaitingWorker] = useState<ServiceWorker | null>(null);

  useEffect(() => {
    const takeParkedPrompt = () => {
      installPrompt = (window as WithParkedPrompt).__slipnoteInstall ?? null;
      announcePrompt();
    };
    takeParkedPrompt();
    window.addEventListener("slipnote-install", takeParkedPrompt);

    if (isNative()) {
      // A tapped notification carries the page to open; only our own pages are opened.
      void PushNotifications.addListener("pushNotificationActionPerformed", ({ notification }) => {
        const url = (notification.data as { url?: string } | undefined)?.url;
        if (url?.startsWith("/")) window.location.assign(url);
      });
    } else if ("serviceWorker" in navigator && process.env.NODE_ENV === "production") {
      void navigator.serviceWorker.register("/sw.js", { scope: "/" }).then((registration) => watchForUpdate(registration, setWaitingWorker));
      // The new worker took over after Reload: load the page again, once.
      let reloading = false;
      navigator.serviceWorker.addEventListener("controllerchange", () => {
        if (!reloading) window.location.reload();
        reloading = true;
      });
    }
    return () => window.removeEventListener("slipnote-install", takeParkedPrompt);
  }, []);

  if (!waitingWorker) return null;
  return (
    <div
      role="status"
      className="fixed inset-x-4 bottom-[calc(4.5rem+env(safe-area-inset-bottom))] z-50 flex items-center gap-3 rounded border-2 border-foreground bg-surface px-4 py-3 shadow-lg lg:inset-x-auto lg:bottom-6 lg:right-6"
    >
      <p className="flex-1 text-sm">A new version of Slipnote is ready.</p>
      <button
        type="button"
        className="rounded bg-foreground px-3 py-1.5 text-sm font-semibold text-background"
        onClick={() => waitingWorker.postMessage({ type: "SKIP_WAITING" })}
      >
        Reload
      </button>
    </div>
  );
}

/** Storage can be off (private modes); then the card simply isn't remembered. */
function wasDismissed() {
  try {
    return window.localStorage.getItem(DISMISSED_KEY) === "1";
  } catch {
    return false;
  }
}
function rememberDismissed() {
  try {
    window.localStorage.setItem(DISMISSED_KEY, "1");
  } catch {}
}

/** Safari on iPhone, the one browser there that can add to the home screen. */
const isIphoneSafari = () => isIphone() && /Safari/.test(navigator.userAgent) && !/CriOS|FxiOS/.test(navigator.userAgent);

/** "Install Slipnote": the browser's own prompt where there is one, the Share-menu steps on iPhone. */
export function InstallCard() {
  const install = useInstallPrompt();
  const [offer, setOffer] = useState<"hidden" | "prompt" | "ios">("hidden");

  useEffect(() => {
    if (wasDismissed() || isNative() || isInstalled()) return;
    /* eslint-disable-next-line react-hooks/set-state-in-effect -- reads the browser once after mount */
    setOffer(install ? "prompt" : isIphoneSafari() ? "ios" : "hidden");
  }, [install]);

  if (offer === "hidden") return null;
  const dismiss = () => {
    rememberDismissed();
    setOffer("hidden");
  };
  return (
    <aside className="panel flex flex-col gap-3 rounded p-4 sm:flex-row sm:items-center">
      <div className="flex-1">
        <p className="text-sm font-semibold">Put Slipnote on your home screen</p>
        <p className="text-xs text-muted">
          {offer === "ios"
            ? "Tap Share in Safari, then Add to Home Screen. It opens full screen and can notify you when something needs you."
            : "It opens in its own window and can notify you when an agent is waiting on you or a reply fails."}
        </p>
      </div>
      <div className="flex gap-2">
        {offer === "prompt" && install && (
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
