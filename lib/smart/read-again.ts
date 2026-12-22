import { TALKING_TO_SOMEONE_ELSE } from "./decide";

/** A stored reading, as far as these rules need it. */
type Reading = { status: string; category: string; source: string; note: string | null; automationId: string; updatedAt: Date };

/**
 * Whether a comment that already has a reading may be read again. Every genuine
 * comment is owed an answer, so a reading that ended in silence for any reason
 * but spam, abuse or a comment meant for somebody else is not final; nor is one
 * held for an approval the campaign no longer asks for. `reader` is the
 * campaign reading now: its own rule to leave short comments alone stands,
 * another campaign's does not.
 */
export function readAgain(row: Reading, reader: { id: string; smartApprovalFirstN: number }): boolean {
  if (row.status === "PENDING_APPROVAL") return reader.smartApprovalFirstN === 0;
  if (row.status !== "IGNORED") return false;
  if (row.category === "spam" || row.category === "abusive" || row.note === TALKING_TO_SOMEONE_ELSE) return false;
  return !(row.source === "rule" && row.automationId === reader.id);
}

/**
 * Whether words that were decided but never went out (the caller has checked
 * the delivery log) may be sent now: only after a wait, so a job still sending
 * them is not raced and a rate limit is not hammered.
 */
export function sendAgain(row: Reading, waitMs: number, now = Date.now()): boolean {
  return ["SENT", "APPROVED", "FAILED"].includes(row.status) && now - row.updatedAt.getTime() > waitMs;
}
