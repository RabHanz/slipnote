"use client";

import { useState } from "react";

interface InvitationAcceptCardProps {
  token: string;
  isSignedIn: boolean;
  invitedEmail: string;
}

const button =
  "inline-flex items-center justify-center rounded-xl bg-accent px-5 py-3 text-sm font-semibold text-white transition hover:bg-accent-hover";

/**
 * The invite page's action. Signed out, it links to sign-in (signing in with
 * the invited address accepts pending invitations by itself); signed in, it
 * joins the workspace and opens the dashboard.
 */
export default function InvitationAcceptCard({ token, isSignedIn, invitedEmail }: InvitationAcceptCardProps) {
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);

  async function accept() {
    setBusy(true);
    setMessage(null);
    let reply: { success?: boolean; error?: string };
    try {
      const response = await fetch("/api/workspace/invitations/accept", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ token }),
      });
      reply = await response.json();
    } catch {
      reply = {}; // offline, or an error page instead of JSON
    }
    if (reply.success) return window.location.assign("/dashboard");
    setMessage(reply.error ?? "Could not accept invitation");
    setBusy(false);
  }

  if (!isSignedIn) {
    return (
      <a href="/login" className={button}>
        Sign in to accept
      </a>
    );
  }

  return (
    <div className="space-y-3">
      <button type="button" onClick={accept} disabled={busy} className={`${button} disabled:opacity-50`}>
        {busy ? "Accepting..." : "Accept invitation"}
      </button>
      {message && <p className="text-sm text-error">{message}</p>}
      <p className="text-xs text-muted">Use the magic link account for {invitedEmail}.</p>
    </div>
  );
}
