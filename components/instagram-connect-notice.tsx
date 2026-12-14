"use client";

import type { ReactNode } from "react";
import { useSearchParams } from "next/navigation";

/**
 * Explains how the last Instagram connect attempt ended. The connect and
 * callback routes redirect to Settings with `?instagram=<status>` (plus
 * `missing=` or `reason=` for two of them); anything else shows nothing.
 */

type Tone = "error" | "warning";

const TONE_CLASSES: Record<Tone, string> = {
  error: "border-error/20 bg-error/10 text-error",
  warning: "border-warning/20 bg-warning/10 text-warning",
};

const SIMPLE_NOTICES = new Map<string, { tone: Tone; title: string; detail: string }>([
  ["denied", {
    tone: "warning",
    title: "Instagram connection cancelled",
    detail: "You declined the permission prompt on Instagram. Start again and accept all requested permissions.",
  }],
  ["invalid", {
    tone: "error",
    title: "Instagram connection expired",
    detail: "The login link was missing or older than 10 minutes. Click Connect Instagram to start a fresh attempt.",
  }],
  ["forbidden", {
    tone: "error",
    title: "Not permitted",
    detail: "Only workspace owners and admins can connect an Instagram account.",
  }],
  ["no_accounts", {
    tone: "warning",
    title: "No Instagram account was shared",
    detail:
      "Meta finished the login but no Instagram account was ticked. Press Connect Instagram again and tick the account, which must be a Creator or Business account.",
  }],
  ["plan_limit", {
    tone: "warning",
    title: "One account on this plan",
    detail: "This workspace's plan covers one Instagram account. Disconnect the current one to connect another.",
  }],
  ["already_connected", {
    tone: "warning",
    title: "Account already connected",
    detail:
      "That Instagram account is connected to another workspace. Disconnect it there first, or connect a different account.",
  }],
]);

const mono = "font-mono text-xs";

export function InstagramConnectNotice() {
  const query = useSearchParams();
  const status = query.get("instagram");

  if (status === "misconfigured") {
    return <MisconfiguredNotice missing={(query.get("missing") ?? "").split(",").filter(Boolean)} />;
  }
  if (status === "failed") return <FailedNotice reason={query.get("reason")} />;

  const notice = status ? SIMPLE_NOTICES.get(status) : undefined;
  if (!notice) return null;
  return (
    <Notice tone={notice.tone} title={notice.title}>
      <p>{notice.detail}</p>
    </Notice>
  );
}

function MisconfiguredNotice({ missing }: { missing: string[] }) {
  const named = missing.length > 0;
  return (
    <Notice tone="error" title="Instagram app not configured">
      <p>
        Set {named ? "these environment variables" : "the required environment variables"} and restart the server:
      </p>
      {named && (
        <ul className="mt-2 space-y-1">
          {missing.map((name) => (
            <li key={name} className={mono}>
              {name}
            </li>
          ))}
        </ul>
      )}
      <p className="mt-2">
        See <span className={mono}>docs/setup.md</span> for how to obtain each value. Note that{" "}
        <span className={mono}>ENCRYPTION_KEY</span> must be a 64-character hex string.
      </p>
    </Notice>
  );
}

function FailedNotice({ reason }: { reason: string | null }) {
  return (
    <Notice tone="error" title="Instagram connection failed">
      <p>
        Instagram accepted the login but the connection could not be completed. This is usually a mismatched
        redirect URI or an app that is missing the required permissions.
      </p>
      {reason && <p className="mt-2 font-mono text-xs break-words opacity-80">{reason}</p>}
    </Notice>
  );
}

function Notice({ tone, title, children }: { tone: Tone; title: string; children: ReactNode }) {
  return (
    <div className={`rounded border p-4 text-sm ${TONE_CLASSES[tone]}`}>
      <p className="font-semibold">{title}</p>
      <div className="mt-1 opacity-90">{children}</div>
    </div>
  );
}
