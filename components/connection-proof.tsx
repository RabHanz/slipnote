"use client";

import { useEffect, useState } from "react";

/**
 * Whether an account is really connected, asked of Instagram when the page
 * opens: proven (something arrived), unproven (signed in, nothing has ever
 * arrived) or broken, with the next step. Replaces a stored "Webhook ready".
 */
interface Health {
  state: "proven" | "unproven" | "broken";
  sentence: string;
  next: string | null;
  facts: { last_note_sent_at: string | null; keywords_listening: number };
}

const TONE = { proven: "bg-success/10 text-success", unproven: "bg-warning/10 text-warning", broken: "bg-error/10 text-error" } as const;
const WORD = { proven: "Proven", unproven: "Not proven yet", broken: "Not working" } as const;

export default function ConnectionProof({ accountId }: { accountId: string }) {
  const [health, setHealth] = useState<Health | null | "error">(null);

  useEffect(() => {
    fetch(`/api/instagram/accounts/${accountId}/health`, { cache: "no-store" })
      .then((r) => r.json())
      .then((p) => setHealth(p.success ? p.data : "error"))
      .catch(() => setHealth("error"));
  }, [accountId]);

  if (health === null) return <p className="mt-1 text-xs text-muted">Asking Instagram…</p>;
  if (health === "error") return <p className="mt-1 text-xs text-muted">Could not check the connection just now.</p>;
  return (
    <div className="mt-2 max-w-md space-y-1" data-testid={`connection-${health.state}`}>
      <span className={`inline-block rounded-full px-2 py-0.5 text-xs font-medium ${TONE[health.state]}`}>{WORD[health.state]}</span>
      <p className="text-xs text-foreground">{health.sentence}</p>
      {health.next && <p className="text-xs text-muted">{health.next}</p>}
      <p className="text-xs text-muted">
        {health.facts.keywords_listening} {health.facts.keywords_listening === 1 ? "keyword" : "keywords"} listening
        {health.facts.last_note_sent_at ? ` · last note sent ${new Date(health.facts.last_note_sent_at).toLocaleDateString()}` : " · no note sent yet"}
      </p>
    </div>
  );
}
