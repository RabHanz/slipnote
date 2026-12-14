import type { DmLog } from "@/app/generated/prisma/client";
import type { EventInput } from "./types";

/**
 * The delivery log, read as events. The worker writes a DmLog row in two dozen
 * places; rather than instrument each one, a row's state is projected here into
 * the events it stands for, in order, under keys that make every projection
 * idempotent. The same function backfills history.
 */

/** The DmLog fields the projection reads. Status is any text, so rows from older code still project. */
export type DmLogRow = Omit<
  Pick<
    DmLog,
    | "id"
    | "workspaceId"
    | "automationId"
    | "instagramAccountId"
    | "commenterId"
    | "commenterName"
    | "commentText"
    | "commentId"
    | "matchedKeyword"
    | "status"
    | "attempts"
    | "dmSentAt"
    | "errorMessage"
    | "publicReplySentAt"
    | "publicReplyText"
    | "variant"
    | "createdAt"
    | "updatedAt"
  >,
  "status"
> & { status: string };

type TriggerKind = "comment" | "message" | "tap" | "files_tap";
type Trigger = { kind: TriggerKind; parentKey: string | null };

/**
 * What started a row, read from its comment id: a real comment, a DM (keyword,
 * story, referral or ad, prefixed "dm:"), or a tap on one of our buttons.
 */
export function triggerOf(commentId: string): Trigger {
  if (commentId.startsWith("dm:")) return { kind: "message", parentKey: `msg:${commentId.slice("dm:".length)}` };
  if (commentId.startsWith("reveal:")) return { kind: "tap", parentKey: null };
  if (commentId.startsWith("files:")) return { kind: "files_tap", parentKey: null };
  return { kind: "comment", parentKey: `comment:${commentId}` };
}

/** How a sent DM's trigger and step are named in its event. */
const SENT_TRIGGER: Record<TriggerKind, string> = { comment: "comment", message: "dm", tap: "button_tap", files_tap: "files_tap" };
const SENT_STEP: Record<TriggerKind, string> = { comment: "first", message: "first", tap: "reveal", files_tap: "files" };

type Shared = Pick<EventInput, "workspaceId" | "instagramAccountId" | "automationId" | "igsid" | "username" | "origin">;

/** The first event: the comment or DM that matched, or the button that was tapped. */
function startEvent(row: DmLogRow, trigger: Trigger, shared: Shared, key: string): EventInput {
  if (trigger.kind === "tap" || trigger.kind === "files_tap") {
    return {
      ...shared,
      type: "button.tapped",
      key,
      occurredAt: row.createdAt,
      actor: "person",
      data: { dm_log_id: row.id, button: trigger.kind === "tap" ? "reveal" : "files" },
    };
  }
  const isComment = trigger.kind === "comment";
  return {
    ...shared,
    type: isComment ? "comment.matched" : "message.matched",
    key,
    parentKey: trigger.parentKey,
    occurredAt: row.createdAt,
    actor: "person",
    keyword: row.matchedKeyword,
    data: { dm_log_id: row.id, comment_id: isComment ? row.commentId : null, comment_text: row.commentText },
  };
}

/** How the DM ended, if it has: sent, failed (one event per failed attempt) or skipped. Still pending gives none. */
function outcomeEvent(row: DmLogRow, trigger: Trigger, shared: Shared, parentKey: string): EventInput | null {
  const common = { ...shared, parentKey, actor: "system" as const };
  if (row.status === "SENT") {
    return {
      ...common,
      type: "dm.sent",
      key: `dm:${row.id}:sent`,
      occurredAt: row.dmSentAt ?? row.updatedAt,
      data: { dm_log_id: row.id, trigger: SENT_TRIGGER[trigger.kind], variant: row.variant ?? 0, step: SENT_STEP[trigger.kind] },
    };
  }
  if (row.status === "FAILED") {
    // Keyed by attempt: a retry that fails again is a second fact.
    return {
      ...common,
      type: "dm.failed",
      key: `dm:${row.id}:failed:${row.attempts}`,
      occurredAt: row.updatedAt,
      data: { dm_log_id: row.id, error: row.errorMessage },
    };
  }
  if (row.status.startsWith("SKIPPED")) {
    return {
      ...common,
      type: "dm.skipped",
      key: `dm:${row.id}:skipped:${row.status}`,
      occurredAt: row.updatedAt,
      data: { dm_log_id: row.id, reason: row.status, detail: row.errorMessage },
    };
  }
  return null;
}

/** The events one delivery-log row stands for: the start, the public reply if one went, and how the DM ended. */
export function eventsOfDmLog(row: DmLogRow): EventInput[] {
  const trigger = triggerOf(row.commentId);
  const shared: Shared = {
    workspaceId: row.workspaceId,
    instagramAccountId: row.instagramAccountId,
    automationId: row.automationId,
    igsid: row.commenterId,
    username: row.commenterName,
    origin: "worker",
  };
  const startKey = `match:${row.id}`;
  const events = [startEvent(row, trigger, shared, startKey)];

  if (row.publicReplySentAt) {
    events.push({
      ...shared,
      type: "reply.sent",
      key: `reply:${row.id}`,
      parentKey: startKey,
      occurredAt: row.publicReplySentAt,
      actor: "system",
      data: { dm_log_id: row.id, text: row.publicReplyText },
    });
  }
  const outcome = outcomeEvent(row, trigger, shared, startKey);
  if (outcome) events.push(outcome);
  return events;
}
