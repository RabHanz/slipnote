import { prisma } from "@/lib/db/client";
import { getSubscribedFields } from "@/lib/meta/client";
import { decryptToken } from "@/lib/meta/oauth";

/**
 * Is this account really connected? "Connected" used to be a flag we set
 * ourselves the day the owner signed in. This asks Instagram now, and looks
 * at what has actually arrived, so the answer is evidence and not a memory.
 */
export const NEEDED_FIELDS = ["comments", "messages"] as const;

export type HealthFacts = {
  tokenOk: boolean;
  tokenError?: string | null;
  subscribedFields: string[];
  connectedAt: Date;
  lastInboundAt: Date | null;
  lastSentAt: Date | null;
};
export type HealthVerdict = { state: "proven" | "unproven" | "broken"; sentence: string; next: string | null };

const ago = (then: Date, now: Date) => {
  const minutes = Math.max(0, Math.round((now.getTime() - then.getTime()) / 60_000));
  if (minutes < 60) return `${minutes} min ago`;
  if (minutes < 48 * 60) return `${Math.round(minutes / 60)} h ago`;
  return `${Math.round(minutes / 1440)} days ago`;
};

/** Pure: what the facts add up to, in a sentence the owner can act on. */
export function verdictOf(f: HealthFacts, now = new Date()): HealthVerdict {
  if (!f.tokenOk) {
    return {
      state: "broken",
      sentence: `Not connected: ${f.tokenError ?? "Instagram refused our sign-in"}.`,
      next: "Connect the account again.",
    };
  }
  const missing = NEEDED_FIELDS.filter((field) => !f.subscribedFields.includes(field));
  if (missing.length > 0) {
    return {
      state: "broken",
      sentence: `Signed in, but Instagram is not sending us ${missing.join(" or ")} for this account.`,
      next: "Press Refresh connection.",
    };
  }
  if (f.lastInboundAt && f.lastInboundAt >= f.connectedAt) {
    return { state: "proven", sentence: `Connected and proven: Instagram last sent us something ${ago(f.lastInboundAt, now)}.`, next: null };
  }
  return {
    state: "unproven",
    sentence: `Connected, not proven yet: Instagram accepts our sign-in and says it will send comments and messages here, but nothing has arrived since this account connected ${ago(f.connectedAt, now)}.`,
    next: "From a second account, comment a live keyword on a post or DM it. The first one that arrives proves the whole path.",
  };
}

export async function accountHealth(workspaceId: string, accountId: string) {
  const account = await prisma.instagramAccount.findFirst({
    where: { id: accountId, workspaceId },
    select: { id: true, username: true, instagramId: true, accessToken: true, connectedAt: true, webhookSubscribed: true },
  });
  if (!account) return null;

  let tokenOk = false;
  let tokenError: string | null = null;
  let subscribedFields: string[] = [];
  // Two different faults: our own saved sign-in being unreadable, and Instagram saying no.
  let token: string | null = null;
  try {
    token = decryptToken(account.accessToken);
  } catch {
    tokenError = "the saved sign-in cannot be read on this server";
  }
  if (token) {
    try {
      subscribedFields = await getSubscribedFields(account.instagramId, token);
      tokenOk = true;
    } catch (error) {
      tokenError = `Instagram refused our sign-in (${error instanceof Error ? error.message.slice(0, 200) : "no answer"})`;
    }
  }
  const [inbound, sent, live] = await Promise.all([
    prisma.journeyEvent.findFirst({
      where: { workspaceId, instagramAccountId: account.id, type: { in: ["comment.received", "message.received"] }, origin: { not: "backfill" } },
      orderBy: { occurredAt: "desc" },
      select: { occurredAt: true },
    }),
    prisma.dmLog.findFirst({ where: { instagramAccountId: account.id, status: "SENT" }, orderBy: { dmSentAt: "desc" }, select: { dmSentAt: true } }),
    prisma.automation.count({ where: { instagramAccountId: account.id, isActive: true, deletedAt: null } }),
  ]);
  const facts: HealthFacts = {
    tokenOk,
    tokenError,
    subscribedFields,
    connectedAt: account.connectedAt,
    lastInboundAt: inbound?.occurredAt ?? null,
    lastSentAt: sent?.dmSentAt ?? null,
  };
  return {
    account_id: account.id,
    username: account.username,
    checked_at: new Date().toISOString(),
    ...verdictOf(facts),
    facts: {
      sign_in_accepted: tokenOk,
      sign_in_error: tokenError,
      instagram_sends_us: subscribedFields,
      connected_at: account.connectedAt.toISOString(),
      last_event_from_instagram_at: facts.lastInboundAt?.toISOString() ?? null,
      last_note_sent_at: facts.lastSentAt?.toISOString() ?? null,
      keywords_listening: live,
    },
  };
}
