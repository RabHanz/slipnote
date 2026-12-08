/**
 * Put history on the event spine: every delivery-log row, captured lead and
 * link click from before the spine existed. Safe to run again: each fact has
 * its key, so a second run writes nothing. Backfilled events are never sent
 * to a webhook.
 *
 *   npm run spine:backfill            # every workspace
 *   npm run spine:backfill -- --dry   # count only
 *
 * What history cannot say: which post an old comment was on (the delivery log
 * never stored it), and who clicked an old link (links carried no slip).
 */
import { prisma } from "@/lib/db/client";
import { isPreviewFetch } from "@/lib/spine/links";
import { eventsOfDmLog, triggerOf } from "@/lib/spine/project";
import { recordEvent } from "@/lib/spine/record";

const dry = process.argv.includes("--dry");
const PAGE = 500;

async function main() {
  const counts = { logs: 0, leads: 0, clicks: 0, previews: 0, written: 0 };
  const write = async (input: Parameters<typeof recordEvent>[0]) => {
    if (dry) return;
    const result = await recordEvent({ ...input, origin: "backfill" });
    if (result?.created) counts.written++;
  };

  for (let cursor: string | undefined; ; ) {
    const rows = await prisma.dmLog.findMany({ orderBy: { id: "asc" }, take: PAGE, ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}) });
    if (rows.length === 0) break;
    cursor = rows[rows.length - 1].id;
    for (const row of [...rows].sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime())) {
      counts.logs++;
      const trigger = triggerOf(row.commentId);
      if (trigger.parentKey) {
        await write({
          workspaceId: row.workspaceId,
          type: trigger.kind === "comment" ? "comment.received" : "message.received",
          key: trigger.parentKey,
          occurredAt: row.createdAt,
          actor: "person",
          origin: "backfill",
          instagramAccountId: row.instagramAccountId,
          igsid: row.commenterId,
          username: row.commenterName,
          data: trigger.kind === "comment" ? { comment_id: row.commentId, comment_text: row.commentText } : { kind: "dm" },
        });
      }
      for (const event of eventsOfDmLog(row)) await write(event);
    }
  }

  for (let cursor: string | undefined; ; ) {
    const rows = await prisma.lead.findMany({ orderBy: { id: "asc" }, take: PAGE, ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}) });
    if (rows.length === 0) break;
    cursor = rows[rows.length - 1].id;
    for (const lead of rows) {
      counts.leads++;
      await write({
        workspaceId: lead.workspaceId,
        type: "lead.captured",
        key: `lead:${lead.id}`,
        occurredAt: lead.createdAt,
        actor: "person",
        origin: "backfill",
        instagramAccountId: lead.instagramAccountId,
        automationId: lead.automationId,
        igsid: lead.igsid,
        username: lead.username,
        ...(lead.kind === "email" ? { email: lead.value } : { phone: lead.value }),
        data: { kind: lead.kind, value: lead.value, lead_id: lead.id },
      });
    }
  }

  for (let cursor: string | undefined; ; ) {
    const rows = await prisma.linkClick.findMany({ orderBy: { id: "asc" }, take: PAGE, ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}) });
    if (rows.length === 0) break;
    cursor = rows[rows.length - 1].id;
    for (const click of rows) {
      // Old rows counted Instagram's preview fetches as clicks; the spine does not.
      const preview = isPreviewFetch("GET", click.userAgent);
      counts[preview ? "previews" : "clicks"]++;
      await write({
        workspaceId: click.workspaceId,
        type: preview ? "link.previewed" : "link.clicked",
        key: `click:${click.id}`,
        occurredAt: click.createdAt,
        actor: preview ? "system" : "person",
        origin: "backfill",
        instagramAccountId: click.instagramAccountId,
        automationId: click.automationId,
        data: { click_id: click.id, link_id: click.trackedLinkId },
      });
    }
  }

  console.log(`[spine-backfill] ${dry ? "dry run, nothing written. " : ""}read ${counts.logs} log rows, ${counts.leads} leads, ${counts.clicks} clicks and ${counts.previews} preview fetches; wrote ${counts.written} new events.`);
}

main()
  .catch((error) => {
    console.error("[spine-backfill] failed:", error instanceof Error ? error.message : error);
    process.exitCode = 1;
  })
  .finally(() => process.exit());
