"use client";

/**
 * Notifications: what reaches your phone and browsers, and which devices get it.
 * The same settings an agent reads and sets with get/set_notification_preferences.
 */

import { useCallback, useEffect, useState } from "react";
import { InstallCard, enableNotificationsHere } from "@/components/pwa";

type Prefs = { holds: boolean; failures: boolean; reconnect: boolean; vapid_public_key: string | null };
type Device = { id: string; kind: string; label: string | null; createdAt: string; lastUsedAt: string | null };

const KINDS: { key: keyof Omit<Prefs, "vapid_public_key">; title: string; detail: string }[] = [
  { key: "holds", title: "An agent needs you", detail: "An agent asked to delete, send or disconnect something and is waiting for your OK." },
  { key: "failures", title: "A reply didn't send", detail: "A DM failed. At most one notice every 15 minutes, however many fail." },
  { key: "reconnect", title: "An account needs reconnecting", detail: "Instagram wouldn't renew the sign-in, so replies will stop until you reconnect." },
];

async function call(url: string, method = "GET", body?: unknown) {
  const res = await fetch(url, {
    method,
    cache: "no-store",
    headers: body ? { "Content-Type": "application/json" } : undefined,
    body: body ? JSON.stringify(body) : undefined,
  });
  const p = await res.json().catch(() => null);
  if (!p?.success) throw new Error(p?.error ?? "Something went wrong");
  return p.data;
}

const when = (iso: string | null) =>
  iso ? new Date(iso).toLocaleString(undefined, { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }) : "not yet";

export default function NotificationsPage() {
  const [prefs, setPrefs] = useState<Prefs | null>(null);
  const [devices, setDevices] = useState<Device[]>([]);
  const [note, setNote] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(() => {
    call("/api/notifications/preferences").then(setPrefs).catch((e) => setNote(e.message));
    call("/api/notifications/devices").then(setDevices).catch(() => {});
  }, []);
  useEffect(load, [load]);

  async function run(fn: () => Promise<string | void>) {
    setBusy(true);
    setNote(null);
    try {
      const msg = await fn();
      if (msg) setNote(msg);
      load();
    } catch (e) {
      setNote(e instanceof Error ? e.message : "Something went wrong");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="mx-auto max-w-2xl space-y-6">
      <InstallCard />

      <section className="panel rounded p-4 sm:p-6">
        <h2 className="text-base font-semibold">What reaches you</h2>
        <ul className="mt-2 divide-y divide-border">
          {KINDS.map((k) => (
            <li key={k.key}>
              <label className="flex min-h-14 cursor-pointer items-center gap-4 py-3">
                <span className="flex-1">
                  <span className="block text-sm font-semibold">{k.title}</span>
                  <span className="block text-xs text-muted">{k.detail}</span>
                </span>
                <input
                  type="checkbox"
                  role="switch"
                  className="h-6 w-11 shrink-0 cursor-pointer appearance-none rounded-full border-2 border-foreground bg-surface transition-colors before:block before:h-4 before:w-4 before:translate-x-0.5 before:rounded-full before:bg-foreground before:transition-transform checked:bg-accent checked:before:translate-x-[1.35rem] checked:before:bg-white disabled:opacity-50"
                  checked={prefs?.[k.key] ?? true}
                  disabled={!prefs || busy}
                  onChange={(e) => run(() => call("/api/notifications/preferences", "PATCH", { [k.key]: e.target.checked }).then(() => undefined))}
                />
              </label>
            </li>
          ))}
        </ul>
      </section>

      <section className="panel space-y-3 rounded p-4 sm:p-6">
        <h2 className="text-base font-semibold">Devices</h2>
        {devices.length === 0 ? (
          <p className="text-sm text-muted">No device gets notifications yet. Turn them on here, on each phone or computer you use.</p>
        ) : (
          <ul className="divide-y divide-border">
            {devices.map((d) => (
              <li key={d.id} className="flex items-center gap-3 py-3">
                <span className="flex-1">
                  <span className="block text-sm">{d.label ?? (d.kind === "fcm" ? "Slipnote app" : "Browser")}</span>
                  <span className="block text-xs text-muted">Last notice: {when(d.lastUsedAt)}</span>
                </span>
                <button
                  type="button"
                  className="rounded border border-border px-3 py-1.5 text-sm text-muted hover:text-foreground disabled:opacity-50"
                  disabled={busy}
                  onClick={() => run(() => call(`/api/notifications/devices/${d.id}`, "DELETE").then(() => "Removed."))}
                >
                  Remove
                </button>
              </li>
            ))}
          </ul>
        )}
        <div className="flex flex-col gap-2 sm:flex-row">
          <button
            type="button"
            className="rounded bg-accent px-4 py-2.5 text-sm font-semibold text-white hover:bg-accent-hover disabled:opacity-50"
            disabled={busy || !prefs}
            onClick={() => run(() => enableNotificationsHere(prefs?.vapid_public_key ?? null))}
          >
            Turn on for this device
          </button>
          <button
            type="button"
            className="rounded border border-border px-4 py-2.5 text-sm text-muted hover:text-foreground disabled:opacity-50"
            disabled={busy || devices.length === 0}
            onClick={() =>
              run(() =>
                call("/api/notifications/test", "POST", {}).then((r: { sent: number; devices: number }) =>
                  r.sent ? `Sent to ${r.sent} of ${r.devices} device${r.devices === 1 ? "" : "s"}.` : "Nothing was delivered. Try turning notifications on again here."
                )
              )
            }
          >
            Send a test
          </button>
        </div>
        {note && (
          <p className="text-sm text-muted" role="status">
            {note}
          </p>
        )}
      </section>
    </div>
  );
}
