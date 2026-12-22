/**
 * Put history on the event spine: every delivery-log row, captured lead and
 * link click from before the spine existed, then the words of both sides: the
 * owner's own replies and DMs, shared posts and unanswered comments, from the
 * stored webhook deliveries and, when asked, from Instagram itself. Safe to run again: each fact has
 * its key, so a second run writes nothing. Backfilled events are never sent
 * to a webhook.
 *
 *   npm run spine:backfill            # every workspace
 *   npm run spine:backfill -- --dry   # count only
 *   npm run spine:backfill -- --instagram   # also read the last 90 days from Instagram (it only reads)
 *
 * What history cannot say: which post an old comment was on (the delivery log
 * never stored it), and who clicked an old link (links carried no slip).
 */
import { prisma } from "@/lib/db/client";
import { getAllUserMedia, getConversationMessages, getConversations, getRecentMediaComments } from "@/lib/meta/client";
import { decryptToken } from "@/lib/meta/oauth";
import { parseCommentEvents, parseMessageEvents, parseTouchEvents, type WebhookTouchEvent } from "@/lib/meta/webhook";
import { recordTouch } from "@/lib/person/touches";
import { isPreviewFetch } from "@/lib/spine/links";
import { eventsOfDmLog, triggerOf } from "@/lib/spine/project";
import { recordEvent } from "@/lib/spine/record";

const dry = process.argv.includes("--dry");
const PAGE = 500;
const INSTAGRAM_DAYS = 90;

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

  const words = { comments: 0, messages: 0, byUs: 0, unread: 0 };
  const accounts = await prisma.instagramAccount.findMany({ select: { id: true, workspaceId: true, instagramId: true, username: true, accessToken: true } });
  const accountOf = new Map(accounts.map((a) => [a.instagramId, a]));
  const comment = async (igId: string, c: { id: string; text?: string; from?: { id?: string; username?: string }; mediaId?: string; permalink?: string; at: Date }) => {
    const account = accountOf.get(igId);
    if (!account || !c.from?.id || !c.text) return;
    words.comments++;
    await write({
      workspaceId: account.workspaceId,
      type: "comment.received",
      key: `comment:${c.id}`,
      occurredAt: c.at,
      actor: "person",
      origin: "backfill",
      instagramAccountId: account.id,
      igsid: c.from.id,
      username: c.from.username ?? null,
      mediaId: c.mediaId ?? null,
      mediaPermalink: c.permalink ?? null,
      data: { comment_id: c.id, comment_text: c.text },
    });
  };
  const touch = async (t: WebhookTouchEvent) => {
    words[t.kind === "received" ? "messages" : "byUs"]++;
    if (dry) return;
    const result = await recordTouch(t, "backfill");
    if (result?.created) counts.written++;
  };

  for (let cursor: string | undefined; ; ) {
    const rows = await prisma.webhookEvent.findMany({ orderBy: { id: "asc" }, take: PAGE, ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}), select: { id: true, payload: true, createdAt: true } });
    if (rows.length === 0) break;
    cursor = rows[rows.length - 1].id;
    for (const { payload, createdAt } of rows) {
      const delivery = (payload ?? {}) as Parameters<typeof parseTouchEvents>[0];
      for (const c of parseCommentEvents(delivery)) {
        await comment(c.instagramAccountId, { id: c.commentId, text: c.commentText, from: { id: c.commenterId, username: c.commenterName }, mediaId: c.originalMediaId ?? c.mediaId, at: createdAt });
      }
      for (const m of parseMessageEvents(delivery)) {
        if (m.messageText) await touch({ instagramAccountId: m.instagramAccountId, kind: "received", id: m.messageId, text: m.messageText, personIgsid: m.senderId, at: createdAt.getTime() });
      }
      for (const t of parseTouchEvents(delivery)) await touch(t);
    }
  }

  // One account that cannot be read (a token run out) never stops the others.
  for (const account of process.argv.includes("--instagram") ? accounts : []) {
    if (!account.accessToken) continue;
    const { instagramId } = account;
    try {
      const token = decryptToken(account.accessToken);
      const since = Date.now() - INSTAGRAM_DAYS * 86_400_000;
      for (const post of await getAllUserMedia(token, 500, instagramId)) {
        if (Date.parse(post.timestamp) < since) break;
        const on = { mediaId: post.id, permalink: post.permalink };
        // Oldest first, and a comment before the replies under it, so each reply finds its person.
        for (const c of (await getRecentMediaComments(token, post.id, since)).reverse()) {
          if (c.from?.id !== instagramId) await comment(instagramId, { id: c.id, text: c.text, from: c.from, ...on, at: new Date(c.timestamp) });
          for (const r of [...(c.replies?.data ?? [])].sort((a, b) => String(a.timestamp).localeCompare(String(b.timestamp)))) {
            if (!r.timestamp || !r.text) continue;
            if (r.from?.id === instagramId) await touch({ instagramAccountId: instagramId, kind: "reply", id: r.id, text: r.text, parentId: c.id, mediaId: post.id, at: Date.parse(r.timestamp) });
            else await comment(instagramId, { id: r.id, text: r.text, from: r.from, ...on, at: new Date(r.timestamp) });
          }
        }
      }
      for (const conversation of await getConversations(token, instagramId)) {
        for (const m of (await getConversationMessages(token, conversation.id)).reverse()) {
          // Instagram leaves the words out of cards and shared posts here; the stored deliveries have those.
          if (!m.message || !m.created_time) continue;
          const ours = m.from?.id === instagramId;
          const person = ours ? m.to?.data?.[0]?.id : m.from?.id;
          if (person) await touch({ instagramAccountId: instagramId, kind: ours ? "sent" : "received", id: m.id, text: m.message, personIgsid: person, at: Date.parse(m.created_time) });
        }
      }
    } catch (error) {
      words.unread++;
      console.error(`[spine-backfill] @${account.username} not fully read from Instagram:`, error instanceof Error ? error.message : error);
    }
  }

  console.log(`[spine-backfill] words: ${words.comments} comments, ${words.messages} messages from people, ${words.byUs} from the accounts themselves${words.unread ? `; ${words.unread} accounts not fully read` : ""}.`);
  console.log(`[spine-backfill] ${dry ? "dry run, nothing written. " : ""}read ${counts.logs} log rows, ${counts.leads} leads, ${counts.clicks} clicks and ${counts.previews} preview fetches; wrote ${counts.written} new events.`);
}

main()
  .catch((error) => {
    console.error("[spine-backfill] failed:", error instanceof Error ? error.message : error);
    process.exitCode = 1;
  })
  .finally(() => process.exit());
