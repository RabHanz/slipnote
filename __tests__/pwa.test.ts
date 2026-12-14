import { type ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// A stand-in for React's hooks, so the components can be called as functions with no DOM.
const hooks = vi.hoisted(() => ({ slots: [] as unknown[], next: 0, pending: [] as Array<() => void> }));
vi.mock("react", async (real) => ({
  ...(await real<object>()),
  useState: (initial: unknown) => {
    const at = hooks.next++;
    if (!(at in hooks.slots)) hooks.slots[at] = initial;
    return [hooks.slots[at], (v: unknown) => void (hooks.slots[at] = v)];
  },
  useEffect: (effect: () => void | (() => void), deps?: unknown[]) => {
    const at = hooks.next++;
    const before = hooks.slots[at] as { deps?: unknown[] } | undefined;
    if (before && deps && before.deps && deps.every((d, i) => Object.is(d, before.deps![i]))) return;
    hooks.slots[at] = { deps };
    hooks.pending.push(() => ((hooks.slots[at] as { cleanup?: unknown }).cleanup = effect()));
  },
  useSyncExternalStore: (_subscribe: unknown, get: () => unknown) => {
    hooks.next++;
    return get();
  },
}));

const cap = vi.hoisted(() => ({
  native: false,
  listeners: {} as Record<string, (arg: never) => void>,
  requestPermissions: vi.fn(),
  register: vi.fn(),
}));
vi.mock("@capacitor/core", () => ({ Capacitor: { isNativePlatform: () => cap.native } }));
vi.mock("@capacitor/push-notifications", () => ({
  PushNotifications: {
    requestPermissions: cap.requestPermissions,
    register: cap.register,
    addListener: (name: string, fn: (arg: never) => void) => {
      cap.listeners[name] = fn;
      return Promise.resolve({ remove: vi.fn() });
    },
  },
}));

import { InstallCard, PwaRuntime, enableNotificationsHere, isNative, useInstallPrompt } from "../components/pwa";

function run<P>(component: (props: P) => unknown, props = {} as P) {
  hooks.next = 0;
  const out = component(props);
  hooks.pending.splice(0).forEach((effect) => effect());
  return out as ReactElement<Record<string, unknown>> | null;
}
const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

/** A small browser: window events, storage, service worker, push and notifications, all recorded. */
function browser(opts: { ua?: string; sw?: boolean; push?: boolean; standalone?: boolean; storage?: Record<string, string>; production?: boolean } = {}) {
  const windowEvents: Record<string, Array<() => void>> = {};
  const swEvents: Record<string, Array<() => void>> = {};
  const docEvents: Record<string, Array<() => void>> = {};
  const storage = { ...(opts.storage ?? {}) };
  const posts: unknown[] = [];
  const subscription = { toJSON: () => ({ endpoint: "https://push.example/ep", keys: { p256dh: "P", auth: "A" } }) };
  const pushManager = { getSubscription: vi.fn(async () => null as typeof subscription | null), subscribe: vi.fn(async () => subscription) };
  const registration = {
    waiting: null as unknown,
    installing: null as unknown,
    pushManager,
    update: vi.fn(),
    addEventListener: vi.fn(),
  };
  const serviceWorker = {
    ready: Promise.resolve(registration),
    controller: {},
    register: vi.fn(async () => registration),
    addEventListener: (name: string, fn: () => void) => (swEvents[name] ??= []).push(fn),
  };
  const win: Record<string, unknown> = {
    matchMedia: () => ({ matches: Boolean(opts.standalone) }),
    addEventListener: (name: string, fn: () => void) => (windowEvents[name] ??= []).push(fn),
    removeEventListener: (name: string, fn: () => void) => (windowEvents[name] = (windowEvents[name] ?? []).filter((f) => f !== fn)),
    localStorage: { getItem: (k: string) => storage[k] ?? null, setItem: (k: string, v: string) => void (storage[k] = v) },
    location: { assign: vi.fn(), reload: vi.fn() },
  };
  if (opts.push !== false) win.PushManager = function PushManager() {};
  const nav: Record<string, unknown> = { userAgent: opts.ua ?? "Mozilla/5.0 (Linux; Android 14) Chrome/130.0" };
  if (opts.sw !== false) nav.serviceWorker = serviceWorker;
  vi.stubGlobal("window", win);
  vi.stubGlobal("navigator", nav);
  vi.stubGlobal("document", { visibilityState: "visible", addEventListener: (n: string, fn: () => void) => (docEvents[n] ??= []).push(fn) });
  vi.stubGlobal("Notification", { requestPermission: vi.fn(async () => "granted") });
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init: { body: string }) => {
      posts.push({ url, ...init, body: JSON.parse(init.body) });
      return { json: async () => ({ success: true }) };
    })
  );
  vi.stubEnv("NODE_ENV", opts.production === false ? "test" : "production");
  return { win, nav, windowEvents, swEvents, docEvents, storage, posts, registration, pushManager, serviceWorker };
}

beforeEach(() => {
  hooks.slots = [];
  hooks.pending = [];
  cap.native = false;
  cap.listeners = {};
  cap.requestPermissions.mockReset().mockResolvedValue({ receive: "granted" });
  cap.register.mockReset().mockImplementation(async () => cap.listeners.registration?.({ value: "fcm-token-123" } as never));
  // The captured install prompt is module state: start every test without one.
  browser({ production: false });
  run(PwaRuntime);
  hooks.slots = [];
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe("turning notifications on", () => {
  it("signs the native app up with its FCM token", async () => {
    const b = browser({ ua: "Mozilla/5.0 (Linux; Android 14)" });
    cap.native = true;
    expect(isNative()).toBe(true);
    expect(await enableNotificationsHere(null)).toBe("This phone will get notifications.");
    expect(b.posts).toEqual([
      {
        url: "/api/notifications/devices",
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: { kind: "fcm", endpoint: "fcm-token-123", label: "Slipnote app on Android" },
      },
    ]);
  });

  it("explains when the phone has notifications off, or registration fails", async () => {
    browser();
    cap.native = true;
    cap.requestPermissions.mockResolvedValue({ receive: "denied" });
    expect(await enableNotificationsHere(null)).toBe("Notifications are off for Slipnote in this phone's settings.");
    cap.requestPermissions.mockResolvedValue({ receive: "granted" });
    cap.register.mockImplementation(async () => cap.listeners.registrationError?.({ error: "no play services" } as never));
    await expect(enableNotificationsHere(null)).rejects.toThrow("no play services");
  });

  it("explains a browser that can't, an iPhone outside the home screen, and a server with no key", async () => {
    browser({ sw: false });
    expect(await enableNotificationsHere("K")).toBe("This browser can't show notifications.");
    browser({ push: false, ua: "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0) Safari/604.1" });
    expect(await enableNotificationsHere("K")).toBe("On iPhone, add Slipnote to your Home Screen first, then turn notifications on from there.");
    browser({ push: false, standalone: true, ua: "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0) Safari/604.1" });
    expect(await enableNotificationsHere("K")).toBe("This browser can't show notifications.");
    browser();
    expect(await enableNotificationsHere(null)).toBe("Notifications aren't set up on this server yet (no VAPID key).");
  });

  it("explains a blocked site", async () => {
    browser();
    vi.stubGlobal("Notification", { requestPermission: vi.fn(async () => "denied") });
    expect(await enableNotificationsHere("AQAB")).toBe("Notifications are blocked for this site. Allow them in the browser's site settings.");
  });

  it("subscribes the browser with the server's key and saves it", async () => {
    const b = browser({ ua: "Mozilla/5.0 (Macintosh; Mac OS X) Firefox/130.0" });
    expect(await enableNotificationsHere("AQ-_")).toBe("This browser will get notifications.");
    expect(b.pushManager.subscribe).toHaveBeenCalledWith({ userVisibleOnly: true, applicationServerKey: Uint8Array.from([1, 15, 191]) });
    expect(b.posts).toEqual([
      {
        url: "/api/notifications/devices",
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: { kind: "web", endpoint: "https://push.example/ep", keys: { p256dh: "P", auth: "A" }, label: "Firefox on Mac" },
      },
    ]);
  });

  it("reuses an existing subscription, names the browser, and fails loudly when the save is refused", async () => {
    const cases: Array<[string, string]> = [
      ["Mozilla/5.0 (Windows NT 10.0) Chrome/130 Edg/130", "Edge on Windows"],
      ["Mozilla/5.0 (X11; Linux) Chrome/130", "Chrome on Linux"],
      ["Mozilla/5.0 (iPad; CPU OS 18) Safari/604", "Safari on iPhone"],
    ];
    for (const [ua, label] of cases) {
      const b = browser({ ua, standalone: true });
      b.pushManager.getSubscription.mockResolvedValue({ toJSON: () => ({ endpoint: "e", keys: { p256dh: "p", auth: "a" } }) });
      await enableNotificationsHere("AQAB");
      expect(b.pushManager.subscribe).not.toHaveBeenCalled();
      expect((b.posts[0] as { body: { label: string } }).body.label).toBe(label);
    }
    browser();
    vi.stubGlobal("fetch", vi.fn(async () => ({ json: async () => ({ success: false, error: "Not a browser push service URL" }) })));
    await expect(enableNotificationsHere("AQAB")).rejects.toThrow("Not a browser push service URL");
    vi.stubGlobal("fetch", vi.fn(async () => ({ json: async () => Promise.reject(new Error("not json")) })));
    await expect(enableNotificationsHere("AQAB")).rejects.toThrow("Could not save this device");
  });
});

describe("the install prompt", () => {
  it("is offered once the browser's event was caught, and used up after", async () => {
    const b = browser();
    expect(run(useInstallPrompt as () => unknown)).toBeNull();
    const prompt = { prompt: vi.fn(async () => {}), userChoice: Promise.resolve({ outcome: "accepted" }) };
    b.win.__slipnoteInstall = prompt;
    run(PwaRuntime);
    hooks.slots = [];
    const install = run(useInstallPrompt as () => unknown) as unknown as () => Promise<void>;
    await install();
    expect(prompt.prompt).toHaveBeenCalled();
    expect(b.win.__slipnoteInstall).toBeUndefined();
    hooks.slots = [];
    expect(run(useInstallPrompt as () => unknown)).toBeNull();
  });

  it("hears a prompt caught after the page started, and stops listening when unmounted", () => {
    const b = browser({ production: false });
    run(PwaRuntime);
    expect(b.windowEvents["slipnote-install"]).toHaveLength(1);
    b.win.__slipnoteInstall = { prompt: vi.fn(), userChoice: Promise.resolve({ outcome: "dismissed" }) };
    b.windowEvents["slipnote-install"][0]();
    hooks.slots = [];
    expect(run(useInstallPrompt as () => unknown)).toEqual(expect.any(Function));
    b.win.__slipnoteInstall = undefined;
    b.windowEvents["slipnote-install"][0]();
  });
});

describe("the app runtime", () => {
  it("opens a tapped notification's own page in the native app, and nothing else", () => {
    const b = browser();
    cap.native = true;
    run(PwaRuntime);
    cap.listeners.pushNotificationActionPerformed({ notification: { data: { url: "/settings/agents?hold=h1" } } } as never);
    cap.listeners.pushNotificationActionPerformed({ notification: { data: { url: "https://evil.example" } } } as never);
    cap.listeners.pushNotificationActionPerformed({ notification: {} } as never);
    expect((b.win.location as { assign: ReturnType<typeof vi.fn> }).assign.mock.calls).toEqual([["/settings/agents?hold=h1"]]);
    expect(b.serviceWorker.register).not.toHaveBeenCalled();
  });

  it("registers the service worker only in production", () => {
    let b = browser({ production: false });
    run(PwaRuntime);
    expect(b.serviceWorker.register).not.toHaveBeenCalled();
    hooks.slots = [];
    b = browser();
    run(PwaRuntime);
    expect(b.serviceWorker.register).toHaveBeenCalledWith("/sw.js", { scope: "/" });
  });

  it("offers a reload when a new version is waiting, and reloads once when it takes over", async () => {
    const b = browser();
    const worker = { state: "installed", addEventListener: vi.fn(), postMessage: vi.fn() };
    b.registration.waiting = worker;
    expect(run(PwaRuntime)).toBeNull();
    await flush();
    const banner = run(PwaRuntime)!;
    expect(renderToStaticMarkup(banner)).toMatchSnapshot();
    const button = (banner.props.children as ReactElement[])[1] as ReactElement<{ onClick: () => void }>;
    button.props.onClick();
    expect(worker.postMessage).toHaveBeenCalledWith({ type: "SKIP_WAITING" });
    b.swEvents.controllerchange.forEach((fn) => fn());
    b.swEvents.controllerchange.forEach((fn) => fn());
    expect((b.win.location as { reload: ReturnType<typeof vi.fn> }).reload).toHaveBeenCalledTimes(1);
  });

  it("watches an installing worker and checks for updates when the app comes back", async () => {
    const b = browser();
    const listeners: Record<string, () => void> = {};
    const worker = { state: "installing", addEventListener: (n: string, fn: () => void) => (listeners[n] = fn), postMessage: vi.fn() };
    b.registration.installing = worker;
    run(PwaRuntime);
    await flush();
    expect(run(PwaRuntime)).toBeNull();
    worker.state = "installed";
    listeners.statechange();
    expect(run(PwaRuntime)).not.toBeNull();
    expect(b.registration.addEventListener).toHaveBeenCalledWith("updatefound", expect.any(Function));
    b.docEvents.visibilitychange[0]();
    expect(b.registration.update).toHaveBeenCalled();
  });

  it("offers no reload on the first install, when nothing controls the page yet", async () => {
    const b = browser();
    b.serviceWorker.controller = null as never;
    b.registration.waiting = { state: "installed", addEventListener: vi.fn(), postMessage: vi.fn() };
    run(PwaRuntime);
    await flush();
    expect(run(PwaRuntime)).toBeNull();
  });
});

describe("the install card", () => {
  const safari = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0) Version/18.0 Mobile/15E148 Safari/604.1";

  it("shows the iPhone steps in Safari, and the Install button where the browser offers one", () => {
    browser({ ua: safari });
    run(InstallCard);
    expect(renderToStaticMarkup(run(InstallCard)!)).toMatchSnapshot("iphone");
    const b = browser();
    b.win.__slipnoteInstall = { prompt: vi.fn(), userChoice: Promise.resolve({ outcome: "accepted" }) };
    hooks.slots = [];
    run(PwaRuntime);
    hooks.slots = [];
    run(InstallCard);
    expect(renderToStaticMarkup(run(InstallCard)!)).toMatchSnapshot("prompt");
  });

  it("stays hidden once dismissed, in the app, when installed, and in other iPhone browsers", () => {
    browser({ ua: safari, storage: { "slipnote:install-dismissed": "1" } });
    run(InstallCard);
    expect(run(InstallCard)).toBeNull();
    for (const setup of [() => browser({ ua: safari, standalone: true }), () => browser({ ua: safari.replace("Safari", "CriOS/130 Safari") }), () => browser()]) {
      hooks.slots = [];
      setup();
      run(InstallCard);
      expect(run(InstallCard)).toBeNull();
    }
    hooks.slots = [];
    browser({ ua: safari });
    cap.native = true;
    run(InstallCard);
    expect(run(InstallCard)).toBeNull();
  });

  it("remembers Not now", () => {
    const b = browser({ ua: safari });
    run(InstallCard);
    const card = run(InstallCard)!;
    const html = renderToStaticMarkup(card);
    expect(html).toContain("Not now");
    const notNow = ((card.props.children as ReactElement[])[1].props as { children: ReactElement[] }).children[1] as ReactElement<{ onClick: () => void }>;
    notNow.props.onClick();
    expect(b.storage["slipnote:install-dismissed"]).toBe("1");
    expect(run(InstallCard)).toBeNull();
  });
});
