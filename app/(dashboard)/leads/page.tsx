"use client";

/** Leads: the emails and phone numbers people typed into your DMs. */

import { useEffect, useState } from "react";
import AccountSelect, { type AccountOption } from "@/components/account-select";

interface LeadRow {
  id: string;
  createdAt: string;
  account: string;
  username: string | null;
  kind: string;
  value: string;
  campaign: string | null;
  emailSent: boolean;
  keyword: string | null;
  post: string | null;
  partner: string | null;
}

export default function LeadsPage() {
  const [accounts, setAccounts] = useState<AccountOption[]>([]);
  const [accountId, setAccountId] = useState("all");
  const [leads, setLeads] = useState<LeadRow[] | null>(null);

  useEffect(() => {
    fetch("/api/instagram/accounts")
      .then((r) => r.json())
      .then((p) => p.success && setAccounts(p.data.instagramAccounts ?? []))
      .catch(() => setAccounts([]));
  }, []);

  useEffect(() => {
    fetch(`/api/leads?instagramAccountId=${accountId}`, { cache: "no-store" })
      .then((r) => r.json())
      .then((p) => setLeads(p.success ? p.data.leads : []))
      .catch(() => setLeads([]));
  }, [accountId]);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-lg font-semibold text-foreground">People who left an email or phone</h1>
          <p className="text-xs text-muted">
            Emails and phone numbers people sent you to get a campaign&apos;s link.
          </p>
        </div>
        <div className="flex items-end gap-3">
          {accounts.length > 1 && (
            <AccountSelect
              accounts={accounts}
              value={accountId}
              onChange={setAccountId}
              includeAll
            />
          )}
          <a
            href={`/api/leads?instagramAccountId=${accountId}&format=csv`}
            className="rounded bg-accent px-4 py-2 text-sm font-semibold text-white hover:bg-accent-hover"
            data-testid="leads-csv"
          >
            Download CSV
          </a>
        </div>
      </div>

      {leads === null ? (
        <p className="text-sm text-muted">Loading…</p>
      ) : leads.length === 0 ? (
        <p className="rounded border border-border p-6 text-sm text-muted">
          No leads yet. Turn on &quot;Ask for their email or phone&quot; in a campaign
          and they show up here.
        </p>
      ) : (
        <div className="overflow-x-auto rounded border border-border">
          <table className="w-full text-left text-sm">
            <thead className="border-b border-border text-xs text-muted">
              <tr>
                <th className="px-3 py-2 font-medium">When</th>
                <th className="px-3 py-2 font-medium">Who</th>
                <th className="px-3 py-2 font-medium">Email or phone</th>
                <th className="px-3 py-2 font-medium">Came from</th>
                <th className="px-3 py-2 font-medium">Campaign</th>
                <th className="px-3 py-2 font-medium">Link emailed</th>
              </tr>
            </thead>
            <tbody>
              {leads.map((l) => (
                <tr key={l.id} className="border-b border-border last:border-0">
                  <td className="whitespace-nowrap px-3 py-2 text-muted">
                    {new Date(l.createdAt).toLocaleString()}
                  </td>
                  <td className="px-3 py-2">{l.username ? `@${l.username}` : "—"}</td>
                  <td className="px-3 py-2 font-medium text-foreground">{l.value}</td>
                  <td className="px-3 py-2 text-muted">
                    {l.keyword && <span className="font-mono text-foreground">{l.keyword.toUpperCase()}</span>}
                    {l.post && (
                      <a href={l.post} target="_blank" rel="noreferrer" className="block text-xs hover:underline">
                        {l.post.replace(/^https?:\/\/(www\.)?instagram\.com/, "").replace(/\/$/, "")}
                      </a>
                    )}
                    {l.partner && <span className="block text-xs">via {l.partner}</span>}
                    {!l.keyword && !l.post && !l.partner && "—"}
                  </td>
                  <td className="px-3 py-2 text-muted">{l.campaign ?? "—"}</td>
                  <td className="px-3 py-2 text-muted">
                    {l.kind === "email" ? (l.emailSent ? "Yes" : "Not yet") : "—"}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
