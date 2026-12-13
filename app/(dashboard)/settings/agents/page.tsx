"use client";

/**
 * Agents and API: the keys agents use, what they are waiting on you to confirm,
 * what they did, where events go, and what was recently deleted.
 */

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";

type Key = { id: string; name: string; kind: string; client: string | null; prefix: string; scopes: string[]; lastUsedAt: string | null; revokedAt: string | null; createdAt: string };
type Hold = { id: string; title: string; agent: string; client: string; capability: string; preview: unknown; reason: string | null; status: string; createdAt: string; expiresAt: string };
type Activity = { id: string; label: string; capability: string; outcome: string; createdAt: string };
type Hook = { id: string; url: string; events: string[]; active: boolean };
type Delivery = { id: string; event: string; status: string; attempts: number; responseCode: number | null; error: string | null; createdAt: string };
type Deleted = { id: string; name: string; keywords: string[]; purgeAt: string; provenance: { label: string } | null };

const EVENTS = ["comment.received", "comment.matched", "dm.sent", "dm.failed", "lead.captured", "link.opened"];
const input =
  "w-full rounded-lg border border-border bg-surface px-3 py-2 text-sm text-foreground placeholder:text-zinc-500 focus:border-accent/40 focus:outline-none";
const primary = "rounded bg-accent px-4 py-2 text-sm font-semibold text-white hover:bg-accent-hover disabled:opacity-50";
const secondary = "rounded border border-border px-3 py-1.5 text-sm text-muted hover:text-foreground disabled:opacity-50";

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

const when = (iso: string) => new Date(iso).toLocaleString(undefined, { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });

export default function AgentsPage() {
  const [keys, setKeys] = useState<Key[]>([]);
  const [holds, setHolds] = useState<Hold[]>([]);
  const [activity, setActivity] = useState<Activity[]>([]);
  const [hooks, setHooks] = useState<Hook[] | null>(null);
  const [deleted, setDeleted] = useState<Deleted[]>([]);
  const [deliveries, setDeliveries] = useState<Record<string, Delivery[]>>({});
  const [name, setName] = useState("");
  const [scopes, setScopes] = useState<string[]>(["read", "write"]);
  const [secret, setSecret] = useState<string | null>(null);
  const [hookUrl, setHookUrl] = useState("");
  const [hookEvents, setHookEvents] = useState<string[]>(EVENTS);
  const [hookSecret, setHookSecret] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);

  const load = useCallback(() => {
    call("/api/agents/keys").then(setKeys).catch(() => {});
    call("/api/agents/holds?status=pending").then(setHolds).catch(() => {});
    call("/api/agents/activity?limit=20").then(setActivity).catch(() => {});
    call("/api/agents/webhooks").then(setHooks).catch(() => setHooks(null));
    call("/api/automations/deleted").then(setDeleted).catch(() => {});
  }, []);
  useEffect(load, [load]);

  // A "needs you" notification links to ?hold=<id>: bring that one into view once loaded.
  useEffect(() => {
    const id = new URLSearchParams(window.location.search).get("hold");
    if (id && holds.some((h) => h.id === id)) {
      window.location.hash = `hold-${id}`;
    }
  }, [holds]);

  async function act(fn: () => Promise<unknown>, done: string) {
    setNote(null);
    try {
      await fn();
      setNote(done);
      load();
    } catch (e) {
      setNote(e instanceof Error ? e.message : "Something went wrong");
    }
  }

  return (
    <div className="mx-auto max-w-2xl space-y-8">
      <div>
        <Link href="/settings" className="text-xs text-muted hover:text-foreground">
          ← Settings
        </Link>
        <h1 className="mt-2 text-lg font-semibold text-foreground">Agents and API</h1>
        <p className="mt-1 text-sm text-muted">
          An agent can do anything you can do here: through MCP at <code className="font-mono text-xs">/mcp</code>, the REST API at{" "}
          <code className="font-mono text-xs">/api/v1</code>, or <code className="font-mono text-xs">npx slipnote</code>.{" "}
          <Link href="/docs/agents" className="underline">
            How it works
          </Link>
        </p>
        {note && <p className="mt-2 text-xs text-muted" role="status">{note}</p>}
      </div>

      {holds.length > 0 && (
        <section className="panel space-y-3 rounded border-accent/60 p-4 sm:p-6">
          <h2 className="text-base font-semibold">Waiting for your OK</h2>
          <p className="text-xs text-muted">Nothing below has happened. Each runs only when you confirm it.</p>
          {holds.map((h) => (
            <div key={h.id} id={`hold-${h.id}`} className="scroll-mt-24 space-y-2 border-t border-border pt-3 target:ring-2 target:ring-accent">
              <p className="text-sm">
                <span className="font-semibold">{h.agent}</span> through {h.client} asks to {h.title.toLowerCase()}
                {h.reason ? `, because: ` : ""}
              </p>
              <pre className="max-h-48 overflow-auto rounded bg-surface p-2 text-xs">{JSON.stringify(h.preview, null, 2)}</pre>
              <div className="flex gap-2">
                <button type="button" className={primary} onClick={() => act(() => call(`/api/agents/holds/${h.id}/confirm`, "POST", {}), "Done")}>
                  Confirm
                </button>
                <button type="button" className={secondary} onClick={() => act(() => call(`/api/agents/holds/${h.id}/cancel`, "POST", {}), "Cancelled")}>
                  Cancel
                </button>
                <span className="self-center text-xs text-muted">Expires {when(h.expiresAt)}</span>
              </div>
            </div>
          ))}
        </section>
      )}

      <section className="panel space-y-3 rounded p-4 sm:p-6">
        <h2 className="text-base font-semibold">API keys</h2>
        <p className="text-xs text-muted">
          One key per agent. Its name shows beside everything it changes. Read sees everything; write changes campaigns and settings; send
          messages people.
        </p>
        {secret && (
          <div className="rounded border border-accent/60 p-3">
            <p className="text-xs font-semibold">Copy this key now. It is shown once.</p>
            <code className="mt-1 block break-all font-mono text-xs">{secret}</code>
          </div>
        )}
        <div className="flex flex-wrap items-center gap-2">
          <input value={name} onChange={(e) => setName(e.target.value)} placeholder="Agent name, e.g. Claude" className={`${input} max-w-[14rem]`} aria-label="Agent name" />
          {["read", "write", "send"].map((s) => (
            <label key={s} className="flex items-center gap-1 text-sm">
              <input type="checkbox" checked={scopes.includes(s)} onChange={(e) => setScopes(e.target.checked ? [...scopes, s] : scopes.filter((x) => x !== s))} />
              {s}
            </label>
          ))}
          <button
            type="button"
            disabled={!name.trim() || scopes.length === 0}
            className={primary}
            onClick={() =>
              act(async () => {
                const k = await call("/api/agents/keys", "POST", { name, scopes });
                setSecret(k.secret);
                setName("");
              }, "Key made")
            }
          >
            Make key
          </button>
        </div>
        <ul className="divide-y divide-border">
          {keys.map((k) => (
            <li key={k.id} className="flex items-center justify-between gap-3 py-2 text-sm">
              <span className={k.revokedAt ? "text-muted line-through" : ""}>
                <span className="font-semibold">{k.name}</span>
                {k.kind === "oauth" ? ` (signed in from ${k.client ?? "an MCP client"})` : ""} · <code className="font-mono text-xs">{k.prefix}…</code> ·{" "}
                {k.scopes.join(", ")} · {k.lastUsedAt ? `used ${when(k.lastUsedAt)}` : "never used"}
              </span>
              {!k.revokedAt && (
                <button type="button" className={secondary} onClick={() => act(() => call(`/api/agents/keys/${k.id}`, "DELETE"), "Key revoked")}>
                  Revoke
                </button>
              )}
            </li>
          ))}
        </ul>
      </section>

      <section className="panel space-y-3 rounded p-4 sm:p-6">
        <h2 className="text-base font-semibold">Webhooks</h2>
        {hooks === null ? (
          <p className="text-xs text-muted">Webhooks need a plan with integrations.</p>
        ) : (
          <>
            <p className="text-xs text-muted">
              We post each event to your URL, signed with a secret, and retry for a day if it does not answer.
            </p>
            {hookSecret && (
              <div className="rounded border border-accent/60 p-3">
                <p className="text-xs font-semibold">Signing secret, shown once</p>
                <code className="mt-1 block break-all font-mono text-xs">{hookSecret}</code>
              </div>
            )}
            <input value={hookUrl} onChange={(e) => setHookUrl(e.target.value)} placeholder="https://…" className={input} aria-label="Webhook URL" />
            <div className="flex flex-wrap gap-3">
              {EVENTS.map((ev) => (
                <label key={ev} className="flex items-center gap-1 font-mono text-xs">
                  <input type="checkbox" checked={hookEvents.includes(ev)} onChange={(e) => setHookEvents(e.target.checked ? [...hookEvents, ev] : hookEvents.filter((x) => x !== ev))} />
                  {ev}
                </label>
              ))}
            </div>
            <button
              type="button"
              disabled={!hookUrl.trim() || hookEvents.length === 0}
              className={primary}
              onClick={() =>
                act(async () => {
                  const h = await call("/api/agents/webhooks", "POST", { url: hookUrl, events: hookEvents });
                  setHookSecret(h.secret);
                  setHookUrl("");
                }, "Webhook added")
              }
            >
              Add webhook
            </button>
            <ul className="divide-y divide-border">
              {hooks.map((h) => (
                <li key={h.id} className="space-y-2 py-2 text-sm">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="break-all">
                      {h.url} <span className="text-xs text-muted">· {h.events.join(", ")}</span>
                    </span>
                    <span className="flex gap-2">
                      <button type="button" className={secondary} onClick={() => act(() => call(`/api/agents/webhooks/${h.id}/test`, "POST", {}), "Test sent")}>
                        Test
                      </button>
                      <button
                        type="button"
                        className={secondary}
                        onClick={() => call(`/api/agents/webhooks/${h.id}/deliveries`).then((d) => setDeliveries({ ...deliveries, [h.id]: d }))}
                      >
                        Log
                      </button>
                      <button type="button" className={secondary} onClick={() => act(() => call(`/api/agents/webhooks/${h.id}`, "DELETE"), "Webhook removed")}>
                        Remove
                      </button>
                    </span>
                  </div>
                  {deliveries[h.id] && (
                    <ul className="font-mono text-xs text-muted">
                      {deliveries[h.id].length === 0 && <li>No deliveries yet.</li>}
                      {deliveries[h.id].map((d) => (
                        <li key={d.id}>
                          {when(d.createdAt)} {d.event} · {d.status} · {d.attempts} {d.attempts === 1 ? "try" : "tries"}
                          {d.responseCode ? ` · ${d.responseCode}` : ""}
                          {d.error ? ` · ${d.error}` : ""}
                        </li>
                      ))}
                    </ul>
                  )}
                </li>
              ))}
            </ul>
          </>
        )}
      </section>

      <section className="panel space-y-3 rounded p-4 sm:p-6">
        <h2 className="text-base font-semibold">What agents did</h2>
        {activity.length === 0 ? (
          <p className="text-xs text-muted">No agent has changed anything yet.</p>
        ) : (
          <ul className="divide-y divide-border text-sm">
            {activity.map((a) => (
              <li key={a.id} className="flex justify-between gap-3 py-2">
                <span>
                  {a.label} <span className="font-mono text-xs text-muted">{a.capability}</span>
                  {a.outcome !== "ok" && <span className="ml-1 text-xs text-muted">({a.outcome.replace("_", " ")})</span>}
                </span>
                <span className="shrink-0 text-xs text-muted">{when(a.createdAt)}</span>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className="panel space-y-3 rounded p-4 sm:p-6">
        <h2 className="text-base font-semibold">Recently deleted</h2>
        <p className="text-xs text-muted">Deleted campaigns stay here for 30 days. A restored campaign comes back paused.</p>
        {deleted.length === 0 ? (
          <p className="text-xs text-muted">Nothing deleted.</p>
        ) : (
          <ul className="divide-y divide-border text-sm">
            {deleted.map((d) => (
              <li key={d.id} className="flex items-center justify-between gap-3 py-2">
                <span>
                  <span className="font-semibold">{d.name}</span> <span className="text-xs text-muted">{d.keywords.join(", ")} · gone for good {when(d.purgeAt)}</span>
                  {d.provenance && <span className="block text-xs text-muted">{d.provenance.label}</span>}
                </span>
                <button type="button" className={secondary} onClick={() => act(() => call(`/api/automations/${d.id}/restore`, "POST", {}), "Restored, paused")}>
                  Restore
                </button>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
