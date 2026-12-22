import { prisma } from "@/lib/db/client";
import { getBaseUrl } from "@/lib/env";
import { emailOwners } from "@/lib/person/escalate";
import { getRedisConnection } from "@/lib/queue/client";

/**
 * One short email about replies that are held or did not go out, at most every
 * few hours and only when there is something new. An owner with no device
 * registered for push would otherwise never hear of them (22 Dec 2026: three
 * replies waited two days unseen). DMs that need the owner have their own mail
 * (lib/person/escalate.ts).
 */
const EVERY_HOURS = 4;
const SHOWN = 10;

export type DigestLine = { who: string | null; comment: string; reply: string | null; why?: string | null };

/** Pure: the mail. Null when there is nothing to say. */
export function digestMail(input: { held: DigestLine[]; failed: DigestLine[]; other: string[]; url: string }): { subject: string; text: string; html: string } | null {
  const { held, failed, other, url } = input;
  if (held.length + failed.length + other.length === 0) return null;
  const line = (l: DigestLine) =>
    `- ${l.who ? `@${l.who}` : "Someone"}: "${l.comment.replace(/\s+/g, " ").slice(0, 140)}"${l.reply ? ` | our reply: "${l.reply.slice(0, 200)}"` : ""}${l.why ? ` | ${l.why.slice(0, 160)}` : ""}`;
  const part = (title: string, lines: DigestLine[]) =>
    lines.length ? [title, ...lines.slice(0, SHOWN).map(line), ...(lines.length > SHOWN ? [`and ${lines.length - SHOWN} more`] : [])].join("\n") : null;
  const text = [part(`Waiting for your OK (${held.length})`, held), part(`Did not go out (${failed.length})`, failed), ...other, `See them all: ${url}`]
    .filter((p): p is string => Boolean(p))
    .join("\n\n");
  const counts = [held.length && `${held.length} waiting for your OK`, failed.length && `${failed.length} did not go out`].filter(Boolean).join(", ");
  const escaped = text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  return {
    subject: counts ? `Replies: ${counts}` : "Replies: comments are waiting",
    text,
    html: `<div style="font-family:-apple-system,Segoe UI,Helvetica,Arial,sans-serif;font-size:15px;line-height:1.5;color:#111;max-width:560px;white-space:pre-wrap">${escaped}</div>`,
  };
}

/** Called with every comment sweep; does nothing until the next digest is due. */
export async function sendOwnerDigests(now = new Date()): Promise<void> {
  const redis = getRedisConnection();
  for (const workspace of await prisma.workspace.findMany({ select: { id: true } })) {
    const key = `reply-digest:${workspace.id}`;
    const last = Number(await redis.get(key)) || now.getTime() - 24 * 3600_000;
    if (now.getTime() - last < EVERY_HOURS * 3600_000) continue;
    const since = { gt: new Date(last) };
    const [held, unposted, dms, notices] = await Promise.all([
      prisma.smartReply.findMany({ where: { workspaceId: workspace.id, status: "PENDING_APPROVAL", createdAt: since }, orderBy: { createdAt: "desc" } }),
      prisma.smartReply.findMany({ where: { workspaceId: workspace.id, status: "FAILED", updatedAt: since }, orderBy: { updatedAt: "desc" } }),
      prisma.dmLog.findMany({
        where: { workspaceId: workspace.id, status: "FAILED", updatedAt: since },
        orderBy: { updatedAt: "desc" },
        select: { commentId: true, commenterName: true, commentText: true, errorMessage: true },
      }),
      prisma.operationalEvent.findMany({ where: { workspaceId: workspace.id, createdAt: since, message: { startsWith: REPLIES_WAITING } }, distinct: ["message"], select: { message: true } }),
    ]);
    const unpostedIds = new Set(unposted.map((r) => r.commentId));
    const mail = digestMail({
      held: held.map((r) => ({ who: r.commenterName, comment: r.commentText, reply: r.publicReply })),
      failed: [
        ...unposted.map((r) => ({ who: r.commenterName, comment: r.commentText, reply: r.publicReply, why: r.note })),
        ...dms.filter((d) => !unpostedIds.has(d.commentId)).map((d) => ({ who: d.commenterName, comment: d.commentText, reply: null, why: `the DM: ${d.errorMessage ?? "no reason given"}` })),
      ],
      other: notices.map((n) => n.message),
      url: `${getBaseUrl().replace(/\/$/, "")}/inbox?view=smart`,
    });
    if (!mail) continue;
    // Marked before sending: a mail route that is down must not be tried every five minutes.
    await redis.set(key, String(now.getTime()), "EX", 7 * 86400);
    const { error } = await emailOwners(workspace.id, mail, "Slipnote", "holds");
    if (error) console.log("[digest] not mailed:", error);
  }
}

/** How a notice about comments nobody could read starts; the digest finds them by it. */
export const REPLIES_WAITING = "Comments are waiting:";

/** Record, once a day per message, that comments wait for a reason that is not theirs (no model, today's limit). Never throws. */
export async function noteWaiting(workspaceId: string, reason: string): Promise<void> {
  try {
    const message = `${REPLIES_WAITING} ${reason}`;
    const seen = await prisma.operationalEvent.findFirst({ where: { workspaceId, message, createdAt: { gt: new Date(Date.now() - 86400_000) } }, select: { id: true } });
    if (!seen) await prisma.operationalEvent.create({ data: { workspaceId, source: "WORKER", level: "WARNING", message } });
  } catch (error) {
    console.log("[digest] not noted:", error instanceof Error ? error.message : error);
  }
}
