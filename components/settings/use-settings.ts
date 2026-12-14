"use client";

import { useEffect, useState } from "react";
import type { AccountOption } from "@/components/account-select";

type Role = "OWNER" | "ADMIN" | "MEMBER";
export type GrantableRole = "ADMIN" | "MEMBER";

export type ConnectedAccount = AccountOption & {
  tokenExpiresAt: string | null;
  webhookSubscribed: boolean;
};

interface Stats {
  dmsSentMonth: number;
  instagramAccounts: ConnectedAccount[];
}

export interface Team {
  currentUserRole: Role;
  members: Array<{
    id: string;
    role: Role;
    createdAt: string;
    user: { id: string; email: string | null; name: string | null };
  }>;
  invitations: Array<{ id: string; email: string; role: Role; inviteUrl: string; expiresAt: string }>;
}

/** What is waiting on the server, so only that button shows it. */
export type Pending =
  | { kind: "invite" }
  | { kind: "revoke" | "resubscribe" | "disconnect"; id: string }
  | null;

const json = (init: RequestInit) => ({ ...init, headers: { "Content-Type": "application/json" } });

async function settledData<T>(request: Promise<Response>): Promise<T | null> {
  try {
    const payload = await (await request).json();
    return payload.success ? payload.data : null;
  } catch {
    return null;
  }
}

/** Everything the settings page shows and does. Each section loads on its own: one failing doesn't blank the other. */
export function useSettings() {
  const [stats, setStats] = useState<Stats | null>(null);
  const [team, setTeam] = useState<Team | null>(null);
  const [loading, setLoading] = useState(true);
  const [pending, setPending] = useState<Pending>(null);
  const [inviteEmail, setInviteEmail] = useState("");
  const [inviteRole, setInviteRole] = useState<GrantableRole>("MEMBER");
  const [inviteError, setInviteError] = useState<string | null>(null);

  useEffect(() => {
    const stats = settledData<Stats>(fetch("/api/dashboard/stats"));
    const team = settledData<Team>(fetch("/api/workspace/members"));
    void Promise.all([stats, team]).then(([s, t]) => {
      if (s) setStats(s);
      if (t) setTeam(t);
      setLoading(false);
    });
  }, []);

  const isPending = (kind: NonNullable<Pending>["kind"], id?: string) =>
    pending?.kind === kind && (id === undefined || ("id" in pending && pending.id === id));

  async function invite() {
    setInviteError(null);
    setPending({ kind: "invite" });
    try {
      const res = await fetch("/api/workspace/members", json({ method: "POST", body: JSON.stringify({ email: inviteEmail, role: inviteRole }) }));
      const payload = await res.json();
      if (payload.success) {
        setTeam(payload.data);
        setInviteEmail("");
      } else {
        setInviteError(payload.error ?? "Could not invite member");
      }
    } catch {
      setInviteError("Could not invite member");
    } finally {
      setPending(null);
    }
  }

  async function revoke(invitationId: string) {
    setPending({ kind: "revoke", id: invitationId });
    try {
      await fetch("/api/workspace/members", json({ method: "DELETE", body: JSON.stringify({ invitationId }) }));
      const fresh = await settledData<Team>(fetch("/api/workspace/members"));
      if (fresh) setTeam(fresh);
    } catch {
      // The invite stays listed, which is true: it wasn't withdrawn.
    } finally {
      setPending(null);
    }
  }

  /** Asks Instagram again for every kind of update, and says in a pop-up what it agreed to. */
  async function resubscribe(accountId: string) {
    setPending({ kind: "resubscribe", id: accountId });
    // No answer at all (offline, or not JSON) reads the same as Instagram not answering.
    const payload = await fetch(`/api/instagram/accounts/${accountId}/resubscribe`, { method: "POST" })
      .then((res) => res.json())
      .catch(() => null);
    setPending(null);
    const refused: string[] = payload?.data?.refused ?? [];
    alert(
      !payload?.success
        ? (payload?.error ?? "Instagram did not answer. Try again in a minute.")
        : refused.length
          ? `Done. Instagram turned down: ${refused.join(", ")}.`
          : "Done. This account gets every update it can."
    );
  }

  /** After a yes, disconnects the account and reloads, since campaigns, inbox and stats all change with it. */
  async function disconnect(accountId: string) {
    if (!confirm("Disconnect Instagram? Campaigns for this account will stop sending DMs.")) return;
    setPending({ kind: "disconnect", id: accountId });
    // Reload even if the request failed: the page then shows whether the account is still connected.
    await fetch("/api/instagram/disconnect", json({ method: "POST", body: JSON.stringify({ instagramAccountId: accountId }) })).catch(
      () => undefined
    );
    window.location.reload();
  }

  return {
    loading,
    accounts: stats?.instagramAccounts ?? [],
    dmsSentMonth: stats?.dmsSentMonth ?? 0,
    team,
    canManageTeam: team?.currentUserRole === "OWNER" || team?.currentUserRole === "ADMIN",
    isPending,
    inviteForm: { email: inviteEmail, setEmail: setInviteEmail, role: inviteRole, setRole: setInviteRole, error: inviteError },
    invite,
    revoke,
    resubscribe,
    disconnect,
  };
}

export type Settings = ReturnType<typeof useSettings>;
