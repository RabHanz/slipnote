"use client";

/** Workspace values every campaign can use, and the CRMs each lead goes to. */

import Link from "next/link";
import { useEffect, useState } from "react";

interface Integrations {
  botFields: Record<string, string>;
  hubspotConnected: boolean;
  sheetsConnected: boolean;
  sheetsSpreadsheetId: string | null;
}

const input =
  "w-full rounded-lg border border-border bg-surface px-3 py-2 text-sm text-foreground placeholder:text-zinc-500 focus:border-accent/40 focus:outline-none";

export default function IntegrationsPage() {
  const [data, setData] = useState<Integrations | null>(null);
  const [rows, setRows] = useState<{ key: string; value: string }[]>([]);
  const [hubspot, setHubspot] = useState("");
  const [sheetKey, setSheetKey] = useState("");
  const [sheetId, setSheetId] = useState("");
  const [note, setNote] = useState<string | null>(null);

  function load(d: Integrations) {
    setData(d);
    setRows(Object.entries(d.botFields).map(([key, value]) => ({ key, value })));
    setSheetId(d.sheetsSpreadsheetId ?? "");
  }

  useEffect(() => {
    fetch("/api/workspace/integrations", { cache: "no-store" })
      .then((r) => r.json())
      .then((p) => p.success && load(p.data))
      .catch(() => setNote("Could not load"));
  }, []);

  async function save(patch: Record<string, unknown>, done: string) {
    setNote(null);
    const res = await fetch("/api/workspace/integrations", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(patch),
    });
    const p = await res.json().catch(() => null);
    if (!p?.success) return setNote(p?.error ?? "Not saved");
    load(p.data);
    setNote(done);
  }

  if (!data) return <div className="panel rounded p-8 h-64" />;

  return (
    <div className="max-w-2xl mx-auto space-y-8">
      <div>
        <Link href="/settings" className="text-xs text-muted hover:text-foreground">
          ← Settings
        </Link>
        <h1 className="mt-2 text-lg font-semibold text-foreground">Values and integrations</h1>
        {note && <p className="mt-1 text-xs text-muted">{note}</p>}
      </div>

      <section className="panel space-y-3 rounded p-4 sm:p-6">
        <h2 className="text-base font-semibold">Shared values</h2>
        <p className="text-xs text-muted">
          Write {"{bot.name}"} in any DM and it becomes the value here, in every campaign. Change it
          once, every campaign follows. Answers people give are {"{field.name}"}.
        </p>
        {rows.map((r, i) => (
          <div key={i} className="flex gap-2">
            <input
              value={r.key}
              onChange={(e) => setRows(rows.map((x, idx) => (idx === i ? { ...x, key: e.target.value.replace(/[^\w-]/g, "") } : x)))}
              placeholder="promo"
              className={`${input} max-w-[10rem]`}
              aria-label={`Value ${i + 1} name`}
            />
            <input
              value={r.value}
              onChange={(e) => setRows(rows.map((x, idx) => (idx === i ? { ...x, value: e.target.value } : x)))}
              placeholder="SAVE20 until Sunday"
              className={input}
              aria-label={`Value ${i + 1}`}
            />
            <button type="button" onClick={() => setRows(rows.filter((_, idx) => idx !== i))} className="shrink-0 rounded px-2 text-xs text-muted hover:text-error">
              Remove
            </button>
          </div>
        ))}
        <div className="flex gap-2">
          <button type="button" onClick={() => setRows([...rows, { key: "", value: "" }])} className="rounded-lg border border-dashed border-border px-3 py-2 text-sm text-muted hover:text-foreground">
            + Add a value
          </button>
          <button
            type="button"
            onClick={() =>
              void save({ botFields: Object.fromEntries(rows.filter((r) => r.key).map((r) => [r.key, r.value])) }, "Values saved")
            }
            className="rounded bg-accent px-4 py-2 text-sm font-semibold text-white hover:bg-accent-hover"
          >
            Save values
          </button>
        </div>
      </section>

      <section className="panel space-y-3 rounded p-4 sm:p-6">
        <h2 className="text-base font-semibold">HubSpot</h2>
        <p className="text-xs text-muted">
          Each email or phone someone sends you becomes a HubSpot contact. Paste a private app token with
          the contacts write scope (HubSpot → Settings → Integrations → Private apps).{" "}
          {data.hubspotConnected ? "On." : "Not set up."}
        </p>
        <input type="password" value={hubspot} onChange={(e) => setHubspot(e.target.value)} placeholder="pat-…" className={input} aria-label="HubSpot token" />
        <div className="flex gap-2">
          <button type="button" onClick={() => void save({ hubspotToken: hubspot }, "HubSpot saved").then(() => setHubspot(""))} disabled={!hubspot.trim()} className="rounded bg-accent px-4 py-2 text-sm font-semibold text-white hover:bg-accent-hover disabled:opacity-50">
            Connect HubSpot
          </button>
          {data.hubspotConnected && (
            <button type="button" onClick={() => void save({ hubspotToken: null }, "HubSpot disconnected")} className="rounded border border-border px-4 py-2 text-sm text-muted hover:text-foreground">
              Disconnect
            </button>
          )}
        </div>
      </section>

      <section className="panel space-y-3 rounded p-4 sm:p-6">
        <h2 className="text-base font-semibold">Google Sheets</h2>
        <p className="text-xs text-muted">
          Each lead becomes a row: time, campaign, username, Instagram id, kind, answer. Create a service
          account in Google Cloud with the Sheets API on, share the sheet with its email as an editor,
          and paste its JSON key here. {data.sheetsConnected ? "On." : "Not set up."}
        </p>
        <input value={sheetId} onChange={(e) => setSheetId(e.target.value)} placeholder="Sheet id from its URL" className={input} aria-label="Sheet id" />
        <textarea value={sheetKey} onChange={(e) => setSheetKey(e.target.value)} placeholder='{"type": "service_account", …}' rows={3} className={`${input} resize-none font-mono text-xs`} aria-label="Service account key" />
        <div className="flex gap-2">
          <button
            type="button"
            onClick={() =>
              void save({ sheetsSpreadsheetId: sheetId.trim() || null, ...(sheetKey.trim() ? { sheetsServiceAccount: sheetKey } : {}) }, "Google Sheets saved").then(() => setSheetKey(""))
            }
            className="rounded bg-accent px-4 py-2 text-sm font-semibold text-white hover:bg-accent-hover"
          >
            Save Google Sheets
          </button>
          {data.sheetsConnected && (
            <button type="button" onClick={() => void save({ sheetsServiceAccount: null, sheetsSpreadsheetId: null }, "Google Sheets disconnected")} className="rounded border border-border px-4 py-2 text-sm text-muted hover:text-foreground">
              Disconnect
            </button>
          )}
        </div>
      </section>
    </div>
  );
}
