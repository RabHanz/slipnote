import type { EventInput } from "./types";

/**
 * The delivery log, read as events. The worker writes a DmLog row at two dozen
 * places; instead of instrumenting each, the row's state is projected here,
 * in order, with keys that make every projection idempotent. The same function
 * backfills history.
 */
export type DmLogRow = {
  id: string;
  workspaceId: string;
  automationId: string;
  instagramAccountId: string;
  commenterId: string;
  commenterName: string | null;
  commentText: string;
  commentId: string;
  matchedKeyword: string | null;
  status: string;
  attempts: number;
  dmSentAt: Date | null;
  errorMessage: string | null;
  publicReplySentAt: Date | null;
  publicReplyText: string | null;
  variant: number | null;
  createdAt: Date;
  updatedAt: Date;
};

/** What started this row: a real comment, a DM (keyword, story, referral, ad), or a button tap. */
export function triggerOf(commentId: string): { kind: "comment" | "message" | "tap" | "files_tap"; parentKey: string | null } {
  if (commentId.startsWith("dm:")) return { kind: "message", parentKey: `msg:${commentId.slice(3)}` };
  if (commentId.startsWith("reveal:")) return { kind: "tap", parentKey: null };
  if (commentId.startsWith("files:")) return { kind: "files_tap", parentKey: null };
  return { kind: "comment", parentKey: `comment:${commentId}` };
}

export function eventsOfDmLog(row: DmLogRow): EventInput[] {
  const trigger = triggerOf(row.commentId);
  const base = {
    workspaceId: row.workspaceId,
    instagramAccountId: row.instagramAccountId,
    automationId: row.automationId,
    igsid: row.commenterId,
    username: row.commenterName,
    origin: "worker" as const,
  };
  const out: EventInput[] = [];
  const matchKey = `match:${row.id}`;

  if (trigger.kind === "comment" || trigger.kind === "message") {
    out.push({
      ...base,
      type: trigger.kind === "comment" ? "comment.matched" : "message.matched",
      key: matchKey,
      parentKey: trigger.parentKey,
      occurredAt: row.createdAt,
      actor: "person",
      keyword: row.matchedKeyword,
      data: { dm_log_id: row.id, comment_id: trigger.kind === "comment" ? row.commentId : null, comment_text: row.commentText },
    });
  } else {
    out.push({
      ...base,
      type: "button.tapped",
      key: matchKey,
      occurredAt: row.createdAt,
      actor: "person",
      data: { dm_log_id: row.id, button: trigger.kind === "tap" ? "reveal" : "files" },
    });
  }

  if (row.publicReplySentAt) {
    out.push({
      ...base,
      type: "reply.sent",
      key: `reply:${row.id}`,
      parentKey: matchKey,
      occurredAt: row.publicReplySentAt,
      actor: "system",
      data: { dm_log_id: row.id, text: row.publicReplyText },
    });
  }

  if (row.status === "SENT") {
    out.push({
      ...base,
      type: "dm.sent",
      key: `dm:${row.id}:sent`,
      parentKey: matchKey,
      occurredAt: row.dmSentAt ?? row.updatedAt,
      actor: "system",
      data: { dm_log_id: row.id, trigger: { comment: "comment", message: "dm", tap: "button_tap", files_tap: "files_tap" }[trigger.kind], variant: row.variant ?? 0, step: trigger.kind === "tap" ? "reveal" : trigger.kind === "files_tap" ? "files" : "first" },
    });
  } else if (row.status === "FAILED") {
    out.push({
      ...base,
      type: "dm.failed",
      // One per attempt: a retry that fails again is a second fact.
      key: `dm:${row.id}:failed:${row.attempts}`,
      parentKey: matchKey,
      occurredAt: row.updatedAt,
      actor: "system",
      data: { dm_log_id: row.id, error: row.errorMessage },
    });
  } else if (row.status.startsWith("SKIPPED")) {
    out.push({
      ...base,
      type: "dm.skipped",
      key: `dm:${row.id}:skipped:${row.status}`,
      parentKey: matchKey,
      occurredAt: row.updatedAt,
      actor: "system",
      data: { dm_log_id: row.id, reason: row.status, detail: row.errorMessage },
    });
  }
  return out;
}
