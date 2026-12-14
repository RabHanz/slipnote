"use client";

/** Leads: the emails and phone numbers people typed into your DMs to get a campaign's link. */

import { useEffect, useState } from "react";
import AccountSelect from "@/components/account-select";
import type { AccountOption } from "@/components/account-select";

/** One lead as /api/leads lists it. */
type Lead = {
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
};

const ALL_ACCOUNTS = "all";

/** The workspace's Instagram accounts, for the picker; none if they can't be read. */
function useInstagramAccounts(): AccountOption[] {
  const [list, setList] = useState<AccountOption[]>([]);
  useEffect(() => {
    fetch("/api/instagram/accounts")
      .then((response) => response.json())
      .then((reply) => reply.success && setList(reply.data.instagramAccounts ?? []))
      .catch(() => setList([]));
  }, []);
  return list;
}

/**
 * The leads for one account (or all), null while the first load runs. A reply
 * for an account the person has already moved away from is dropped, so a slow
 * answer can't replace the list on screen.
 */
function useLeads(accountId: string): Lead[] | null {
  const [leads, setLeads] = useState<Lead[] | null>(null);
  useEffect(() => {
    let current = true;
    fetch(`/api/leads?instagramAccountId=${accountId}`, { cache: "no-store" })
      .then((response) => response.json())
      .then((reply) => current && setLeads(reply.success ? reply.data.leads : []))
      .catch(() => current && setLeads([]));
    return () => {
      current = false;
    };
  }, [accountId]);
  return leads;
}

/** A post link without the Instagram host: "/p/C1". */
const shortPostPath = (url: string) => url.replace(/^https?:\/\/(www\.)?instagram\.com/, "").replace(/\/$/, "");

function CameFrom({ lead }: { lead: Lead }) {
  const { keyword, post, partner } = lead;
  return (
    <td className="px-3 py-2 text-muted">
      {keyword && <span className="font-mono text-foreground">{keyword.toUpperCase()}</span>}
      {post && (
        <a href={post} target="_blank" rel="noreferrer" className="block text-xs hover:underline">
          {shortPostPath(post)}
        </a>
      )}
      {partner && <span className="block text-xs">via {partner}</span>}
      {!keyword && !post && !partner && "—"}
    </td>
  );
}

/** Whether the campaign's link was emailed; only an email lead can have been. */
const linkEmailed = (lead: Lead) => (lead.kind === "email" ? (lead.emailSent ? "Yes" : "Not yet") : "—");

const COLUMNS = ["When", "Who", "Email or phone", "Came from", "Campaign", "Link emailed"];

function LeadsTable({ leads }: { leads: Lead[] }) {
  return (
    <div className="overflow-x-auto rounded border border-border">
      <table className="w-full text-left text-sm">
        <thead className="border-b border-border text-xs text-muted">
          <tr>
            {COLUMNS.map((column) => (
              <th key={column} className="px-3 py-2 font-medium">
                {column}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {leads.map((lead) => (
            <tr key={lead.id} className="border-b border-border last:border-0">
              <td className="whitespace-nowrap px-3 py-2 text-muted">{new Date(lead.createdAt).toLocaleString()}</td>
              <td className="px-3 py-2">{lead.username ? `@${lead.username}` : "—"}</td>
              <td className="px-3 py-2 font-medium text-foreground">{lead.value}</td>
              <CameFrom lead={lead} />
              <td className="px-3 py-2 text-muted">{lead.campaign ?? "—"}</td>
              <td className="px-3 py-2 text-muted">{linkEmailed(lead)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export default function LeadsPage() {
  const accounts = useInstagramAccounts();
  const [accountId, setAccountId] = useState(ALL_ACCOUNTS);
  const leads = useLeads(accountId);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-lg font-semibold text-foreground">People who left an email or phone</h1>
          <p className="text-xs text-muted">Emails and phone numbers people sent you to get a campaign&apos;s link.</p>
        </div>
        <div className="flex items-end gap-3">
          {accounts.length > 1 && <AccountSelect accounts={accounts} value={accountId} onChange={setAccountId} includeAll />}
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
          No leads yet. Turn on &quot;Ask for their email or phone&quot; in a campaign and they show up here.
        </p>
      ) : (
        <LeadsTable leads={leads} />
      )}
    </div>
  );
}
