import { NextRequest, NextResponse } from "next/server";
import { Prisma } from "@/app/generated/prisma/client";
import { prisma } from "@/lib/db/client";
import {
  parseCommentEvents,
  parseMessageEvents,
  parsePostbackEvents,
  parseReadEvents,
  parseTouchEvents,
  verifyWebhookSignature,
  type WebhookCommentEvent,
  type WebhookMessageEvent,
  type WebhookPostbackEvent,
  type WebhookReadEvent,
  type WebhookTouchEvent,
} from "@/lib/meta/webhook";
import { getDMQueue, MESSAGE_JOB_NAME, POSTBACK_JOB_NAME, TOUCH_JOB_NAME } from "@/lib/queue/client";

/**
 * Meta's webhook for the Instagram accounts. GET is the one-time subscription
 * handshake; POST is every delivery. A delivery is checked, stored, and turned
 * into worker jobs; the work itself happens in the DM worker, so Meta gets its
 * answer quickly.
 */

/** Someone read an opening DM but didn't tap its button: send the next step anyway after this long. */
const READ_FALLBACK_DELAY_MS = 5 * 60 * 1000;
/** Our own sends are on the timeline by then, so an echo is matched to its send instead of being taken for the owner's hand. */
const TOUCH_DELAY_MS = 30_000;
const COMMENT_JOB_NAME = "process-comment";

type DmQueue = ReturnType<typeof getDMQueue>;
type Payload<T extends (payload: never) => unknown> = Parameters<T>[0];

function fail(error: string, status: number) {
  return NextResponse.json({ success: false, error }, { status });
}

/** Meta's subscription handshake: echo the challenge when the verify token is ours. */
export async function GET(request: NextRequest) {
  const query = request.nextUrl.searchParams;
  const ourToken = process.env.WEBHOOK_VERIFY_TOKEN;
  const isOurs = Boolean(ourToken) && query.get("hub.verify_token") === ourToken;
  if (query.get("hub.mode") === "subscribe" && isOurs) {
    return new NextResponse(query.get("hub.challenge"), { status: 200 });
  }
  return fail("Verification failed", 403);
}

export async function POST(request: NextRequest) {
  const rawBody = await request.text();
  const signature = request.headers.get("x-hub-signature-256");

  if (!verifyWebhookSignature(rawBody, signature)) {
    await recordSignatureFailure(rawBody, signature);
    return fail("Invalid signature", 401);
  }

  let payload: unknown;
  try {
    payload = JSON.parse(rawBody);
  } catch {
    return fail("Invalid JSON", 400);
  }

  const event = await prisma.webhookEvent.create({
    data: { object: objectOf(payload), payload: payload as Prisma.InputJsonValue, status: "PENDING" },
  });

  try {
    await queueJobs(payload, event.id);
    await prisma.webhookEvent.update({
      where: { id: event.id },
      data: { status: "PROCESSED", processedAt: new Date() },
    });
    return NextResponse.json({ success: true }, { status: 200 });
  } catch (error) {
    await prisma.webhookEvent.update({
      where: { id: event.id },
      data: {
        status: "FAILED",
        errorMessage: error instanceof Error ? error.message : "Unknown error",
        processedAt: new Date(),
      },
    });
    return fail("Webhook processing failed", 500);
  }
}

/**
 * A refused signature is logged, never silent: its usual cause is an app
 * secret from the wrong Meta app, and a bare 401 would hide that. Logging is
 * best effort; the answer is 401 either way.
 */
async function recordSignatureFailure(rawBody: string, signature: string | null) {
  await prisma.operationalEvent
    .create({
      data: {
        source: "SYSTEM",
        level: "WARNING",
        message: "Webhook signature verification failed",
        payload: {
          hadSignatureHeader: Boolean(signature),
          bodyLength: rawBody.length,
          bodyPreview: rawBody.slice(0, 200),
        },
      },
    })
    .catch(() => {});
}

/** The delivery's `object` ("instagram"), kept as a column for filtering. */
function objectOf(payload: unknown): string | null {
  return typeof payload === "object" && payload !== null && "object" in payload ? String(payload.object) : null;
}

async function queueJobs(payload: unknown, eventId: string) {
  const queue = getDMQueue();
  const comments = parseCommentEvents(payload as Payload<typeof parseCommentEvents>);
  const postbacks = parsePostbackEvents(payload as Payload<typeof parsePostbackEvents>);
  const messages = parseMessageEvents(payload as Payload<typeof parseMessageEvents>);
  const reads = parseReadEvents(payload as Payload<typeof parseReadEvents>);
  const touches = parseTouchEvents(payload as Payload<typeof parseTouchEvents>);

  await attributeToWorkspace(eventId, [...comments, ...messages, ...touches]);
  for (const comment of comments) await queueComment(queue, comment);
  for (const postback of postbacks) await queuePostback(queue, postback);
  for (const message of messages) await queueMessage(queue, message);
  for (const read of reads) await queueReadFallbacks(queue, read);
  for (const touch of touches) await queueTouch(queue, touch);
}

/**
 * File the stored delivery under the workspace that owns its account, so it
 * shows in that workspace's logs. Done before any job is queued, so a delivery
 * that then fails is still filed. Each account is looked up once; when one
 * delivery spans accounts, the last one found wins.
 */
async function attributeToWorkspace(eventId: string, events: { instagramAccountId: string }[]) {
  let workspaceId: string | undefined;
  for (const instagramId of new Set(events.map((event) => event.instagramAccountId))) {
    const account = await prisma.instagramAccount.findUnique({
      where: { instagramId },
      select: { workspaceId: true },
    });
    if (account) workspaceId = account.workspaceId;
  }
  if (workspaceId) {
    await prisma.webhookEvent.update({ where: { id: eventId }, data: { workspaceId } });
  }
}

// Job ids make a redelivered event a no-op: BullMQ keeps one job per id.
// BullMQ refuses ":" in a custom id, which the ids below account for.

/** A comment: match it against the account's campaigns and reply. */
function queueComment(queue: DmQueue, comment: WebhookCommentEvent) {
  return queue.add(
    COMMENT_JOB_NAME,
    {
      instagramAccountId: comment.instagramAccountId,
      commentId: comment.commentId,
      commentText: comment.commentText,
      commenterId: comment.commenterId,
      commenterName: comment.commenterName,
      mediaId: comment.mediaId,
      originalMediaId: comment.originalMediaId,
      parentId: comment.parentId,
      source: "WEBHOOK",
      live: comment.live,
    },
    { jobId: `comment_${comment.instagramAccountId}_${comment.commentId}` }
  );
}

/** A button tap on an opening DM: send what it promised. */
function queuePostback(queue: DmQueue, postback: WebhookPostbackEvent) {
  // The payload looks like "reveal:<id>", so colons become underscores.
  const tapId = (postback.mid ?? postback.payload).replace(/:/g, "_");
  return queue.add(
    POSTBACK_JOB_NAME,
    {
      instagramAccountId: postback.instagramAccountId,
      userId: postback.userId,
      payload: postback.payload,
      mid: postback.mid,
    },
    { jobId: `postback_${postback.instagramAccountId}_${postback.userId}_${tapId}` }
  );
}

/** A DM to the account: the keyword autoreply, quick replies, story mentions, ref links and ads. */
function queueMessage(queue: DmQueue, message: WebhookMessageEvent) {
  // base64url, not character replacement: it only uses characters BullMQ
  // allows and keeps two different message ids from sharing one job, which
  // would silently drop a reply.
  const messageKey = Buffer.from(message.messageId).toString("base64url");
  return queue.add(
    MESSAGE_JOB_NAME,
    {
      instagramAccountId: message.instagramAccountId,
      messageId: message.messageId,
      messageText: message.messageText,
      senderId: message.senderId,
      kind: message.kind,
      quickReplyPayload: message.quickReplyPayload,
      ref: message.ref,
      adId: message.adId,
    },
    { jobId: `message_${message.instagramAccountId}_${messageKey}` }
  );
}

/** Something said that is only recorded on the person's timeline (lib/person/touches.ts). */
function queueTouch(queue: DmQueue, touch: WebhookTouchEvent) {
  const key = Buffer.from(touch.id).toString("base64url");
  return queue.add(TOUCH_JOB_NAME, touch, { delay: TOUCH_DELAY_MS, jobId: `touch_${touch.kind}_${touch.instagramAccountId}_${key}` });
}

/**
 * Someone read their opening DM. For each live campaign that sent them one,
 * queue the reveal after a grace period, as if they had tapped the button.
 * The worker drops it if a real tap delivered the reveal first.
 */
async function queueReadFallbacks(queue: DmQueue, read: WebhookReadEvent) {
  const openingDms = await prisma.dmLog.findMany({
    where: {
      commenterId: read.userId,
      status: "SENT",
      automation: {
        isActive: true,
        openingDmEnabled: true,
        instagramAccount: { instagramId: read.instagramAccountId },
      },
    },
    select: { automation: { select: { id: true } } },
  });

  for (const campaignId of new Set(openingDms.map((dm) => dm.automation.id))) {
    await queue.add(
      POSTBACK_JOB_NAME,
      {
        instagramAccountId: read.instagramAccountId,
        userId: read.userId,
        payload: `reveal:${campaignId}`,
        fallback: true,
      },
      {
        delay: READ_FALLBACK_DELAY_MS,
        jobId: `read_fallback_${read.instagramAccountId}_${read.userId}_${campaignId}`,
      }
    );
  }
}
