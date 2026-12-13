import { Worker, type Job } from "bullmq";
import {
  getDMQueue,
  getRedisConnection,
  MESSAGE_JOB_NAME,
  POSTBACK_JOB_NAME,
  FOLLOWUP_JOB_NAME,
  type DmQueueJob,
  type ProcessCommentJob,
  type ProcessMessageJob,
  type ProcessPostbackJob,
  type ProcessFollowUpJob,
} from "./client";
import { prisma } from "@/lib/db/client";
import {
  MetaApiError,
  RateLimitError,
  TokenExpiredError,
  getUserFollowStatus,
  sendCommentReply,
  getMediaInfo,
  sendDirectMessage,
  sendDirectMessageWithButton,
  sendDirectMessageWithLinkButton,
  sendPrivateReply,
  sendPrivateReplyWithButton,
  sendPrivateReplyWithLinkButton,
  sendQuickReplies,
  sendAttachment,
  sendCards,
  sendTypingOn,
  type Card,
  type LinkButton,
} from "@/lib/meta/client";
import { emitEvent } from "@/lib/outgoing-webhook";
import { prepareForContact } from "@/lib/flow-steps";
import { pushLead } from "@/lib/integrations";
import { pickFallback, writePublicReply } from "@/lib/smart/public-reply";
import { decideDm, type EscalationStyle } from "@/lib/smart/dm-answer";
import { accountBrain } from "@/lib/knowledge/brain";
import { assemble, briefFor, loadRecord } from "@/lib/person/context";
import { writeMemory } from "@/lib/person/door";
import { openEscalation } from "@/lib/person/escalate";
import { accountPrincipal, modelChain, PROMPT_VERSION } from "@/lib/person/actor";
import { withCampaignEntitlements, workspaceHas } from "@/lib/entitlements";

// Captions and permalinks change rarely; one read per post per worker process is enough.
const mediaCache = new Map<string, { caption: string; permalink: string; timestamp: string }>();
async function mediaInfo(accessToken: string, mediaId: string) {
  if (!mediaCache.has(mediaId)) {
    const info = await getMediaInfo(accessToken, mediaId).catch(() => null);
    if (!info) return { caption: "", permalink: "", timestamp: "" }; // not cached: try again next comment
    mediaCache.set(mediaId, info);
  }
  return mediaCache.get(mediaId)!;
}
const postTopic = async (accessToken: string, mediaId: string) => (await mediaInfo(accessToken, mediaId)).caption;

/** What kind of post a permalink points at; a Live has none. */
export function mediaKindOf(permalink: string, live?: boolean): string | null {
  if (live) return "live";
  if (/\/reels?\//.test(permalink)) return "reel";
  if (/\/p\//.test(permalink)) return "post";
  if (/\/tv\//.test(permalink)) return "video";
  return null;
}

/** The follow gate's answer, kept: who was checked, for which campaign, and what Instagram said. */
async function followStatus(
  automation: { id: string; workspaceId: string; instagramAccountId: string },
  accessToken: string,
  igsid: string
): Promise<boolean | null> {
  const follows = await getUserFollowStatus(accessToken, igsid);
  if (follows !== null && follows !== undefined) {
    const now = new Date();
    await recordEvent({
      workspaceId: automation.workspaceId,
      type: follows ? "follow.confirmed" : "follow.missing",
      // One per answer per hour: someone tapping "I'm following" ten times is one fact.
      key: `follow:${automation.id}:${igsid}:${follows ? "yes" : "no"}:${now.toISOString().slice(0, 13)}`,
      occurredAt: now,
      actor: "system",
      origin: "worker",
      instagramAccountId: automation.instagramAccountId,
      automationId: automation.id,
      igsid,
    });
  }
  return follows;
}

/**
 * A campaign armed ahead of its post: the post must be newer than postsAfter
 * and, when asked, carry one of the keywords in its caption. Unknown post: no.
 */
export function postFits(
  campaign: { postsAfter?: Date | null; captionMustHaveKeyword?: boolean | null; keywords: string[] },
  info: { caption: string; timestamp: string }
): boolean {
  if (campaign.postsAfter) {
    const at = Date.parse(info.timestamp);
    if (Number.isNaN(at) || at < campaign.postsAfter.getTime()) return false;
  }
  if (campaign.captionMustHaveKeyword) {
    const caption = info.caption.toLowerCase();
    if (!campaign.keywords.some((k) => new RegExp(`\\b${k.toLowerCase().replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\b`).test(caption))) {
      return false;
    }
  }
  return true;
}

async function postFitsCampaign(
  campaign: { postsAfter?: Date | null; captionMustHaveKeyword?: boolean | null; keywords: string[]; instagramAccount: { accessToken: string } },
  mediaId: string
): Promise<boolean> {
  if (!campaign.postsAfter && !campaign.captionMustHaveKeyword) return true;
  let token: string;
  try {
    token = decryptToken(campaign.instagramAccount.accessToken);
  } catch {
    return false;
  }
  return postFits(campaign, await mediaInfo(token, mediaId));
}

/** Smart replies on every comment, no keywords: talks in public, never DMs. */
export function isEngagement(a: { keywords: string[]; smartRepliesEnabled: boolean; matchAnyWord: boolean }): boolean {
  return a.keywords.length === 0 && a.smartRepliesEnabled && !a.matchAnyWord;
}

const SMART_RETRY_MS = 15 * 60_000;
const SMART_RETRY_MAX_AGE_MS = 6 * 3600_000;

/** Try the comment again in 15 minutes, while it is under about 6 hours old. */
async function scheduleSmartRetry(job: Job<ProcessCommentJob>): Promise<void> {
  const firstSeenAt = job.data.firstSeenAt ?? new Date(job.timestamp || Date.now()).toISOString();
  if (Date.now() + SMART_RETRY_MS - new Date(firstSeenAt).getTime() > SMART_RETRY_MAX_AGE_MS) {
    console.log(`[DM Worker] Smart reply dropped for ${job.data.commentId}: no model for 6 hours`);
    return;
  }
  const attempt = (job.data.smartRetry ?? 0) + 1;
  await getDMQueue().add(
    "process-comment",
    { ...job.data, smartRetry: attempt, firstSeenAt },
    { delay: SMART_RETRY_MS, jobId: `comment_retry_${job.data.commentId}_${attempt}` }
  );
}

/** The owner answers comments on these posts by hand; no campaign touches them. */
export function isExcludedPost(permalink: string, codes: string[]): boolean {
  return codes.some((code) => code && permalink.includes(`/${code}`));
}

/**
 * The person record for a comment reply or a DM opener (lib/person/context.ts):
 * what this account already knows and did with this commenter. Never throws.
 */
async function personContext(workspaceId: string, accountRowId: string, igsid: string): Promise<{ brief: string; accountName: string | null }> {
  try {
    const [record, account] = await Promise.all([
      loadRecord({ workspaceId, instagramAccountId: accountRowId, igsid }),
      prisma.instagramAccount.findUnique({ where: { id: accountRowId }, select: { name: true, username: true } }),
    ]);
    return { brief: briefFor(record), accountName: account?.name ?? account?.username ?? null };
  } catch (error) {
    console.log("[DM Worker] Person context not read:", formatError(error));
    return { brief: "", accountName: null };
  }
}

/**
 * The public reply for this comment: the smart-replies decision if there is
 * one, else a model-written reply when the campaign asks for it, else the
 * rotation, never repeating what this campaign already said on the post.
 */
async function choosePublicReply(
  automation: { id: string; workspaceId: string; instagramAccountId: string; smartPublicReplyEnabled?: boolean | null; instagramAccount: { brandVoice?: string | null } },
  pool: string[],
  accessToken: string,
  comment: { mediaId: string; commentText: string; commenterName?: string | null; commenterId: string }
): Promise<string | null> {
  const used = (
    await prisma.dmLog.findMany({
      where: { automationId: automation.id, publicReplyText: { not: null } },
      orderBy: { createdAt: "desc" },
      take: 40,
      select: { publicReplyText: true },
    })
  ).map((r) => r.publicReplyText as string);
  if (automation.smartPublicReplyEnabled && (await workspaceHas(automation.workspaceId, "smart_replies"))) {
    const person = await personContext(automation.workspaceId, automation.instagramAccountId, comment.commenterId);
    const written = await writePublicReply({
      username: comment.commenterName,
      commentText: comment.commentText,
      postTopic: await postTopic(accessToken, comment.mediaId),
      brandVoice: automation.instagramAccount.brandVoice,
      accountName: person.accountName,
      personBrief: person.brief,
      used,
    });
    if (written) return written;
  }
  return pickFallback(pool, used);
}
import { attachmentsOf } from "@/lib/media";
import { decryptToken } from "@/lib/meta/oauth";
import { matchKeywords } from "@/lib/utils/keyword-matcher";
import { reserveDMSlot } from "@/lib/utils/rate-limiter";
import {
  releaseWorkspaceDMReservation,
  reserveWorkspaceDMSend,
} from "@/lib/billing/usage";
import { recordWorkerAlert } from "@/lib/ops/worker-health";
import {
  getAwaitingLead,
  getLastInbound,
  isAutomationPaused,
  recordInbound,
  setAwaitingLead,
  tagContact,
  type AwaitingLead,
} from "@/lib/contacts";
import { windowFromLastInbound } from "@/lib/messaging/window";
import {
  extractLead,
  leadKindOf,
  LEAD_PROMPT_DEFAULT,
  LEAD_RETRY,
} from "@/lib/leads";
import { sendLeadEmail } from "@/lib/email/lead-resource";
import { decideSmartReply, type SmartDecision } from "@/lib/smart/decide";
import { bestSmart, earliestHit, keywordHitAt } from "@/lib/smart/one-answer";
import { redisSmartStore } from "@/lib/smart/store";
import { applyFreeWindow, hasFreeWindow, type FreeWindowCampaign } from "@/lib/free-window";
import {
  buildTrackedUrl,
  renderMessageWithTracking,
  renderMessageWithoutLink,
} from "@/lib/tracking/message";
import { recordEvent, settleSpine } from "@/lib/spine/record";
import { issueSlip } from "@/lib/spine/slip";

const BACKOFF_DELAYS = [5 * 60 * 1000, 15 * 60 * 1000, 45 * 60 * 1000];

function formatError(error: unknown): string {
  if (error instanceof MetaApiError) {
    return `Meta API Error ${error.code}: ${error.message}`;
  }
  if (error instanceof Error) {
    return error.message;
  }
  return "Unknown error";
}

// Meta rejections that a plain-text retry cannot fix: the send was refused for
// the conversation, not for the button template. Retrying as text just burns
// the attempt and — worse — overwrites the real error with a misleading one
// ("invalid for a private reply", because the first attempt already used up the
// comment's single allowed private reply).
const NON_TEMPLATE_REJECTIONS = [
  /outside of allowed window/i,
  /invalid for a private reply/i,
  /requested user cannot be found/i,
];

function isTemplateRejection(error: unknown): boolean {
  if (error instanceof TokenExpiredError || error instanceof RateLimitError) {
    return false;
  }
  const message = error instanceof Error ? error.message : "";
  return !NON_TEMPLATE_REJECTIONS.some((pattern) => pattern.test(message));
}

type WorkerTrackedLink = {
  slug: string;
  label: string | null;
  destinationUrl: string;
};

/**
 * Build the tappable link buttons for a DM. The first link uses the campaign's
 * `linkButtonLabel`; each additional link uses its own stored `label`. Capped at
 * Meta's 3-button limit for a button template.
 */
function buildLinkButtons(
  trackedLinks: WorkerTrackedLink[],
  primaryLabel: string | null
): { title: string; url: string }[] {
  return trackedLinks.slice(0, 3).map((link, index) => ({
    url: buildTrackedUrl(link.slug),
    title: (index === 0 ? primaryLabel : link.label) || link.label || "Open link",
  }));
}

/**
 * Fallback text when Meta rejects the button template: render the primary link
 * inline, then append any extra tracked URLs on their own lines so no link is
 * lost.
 */
function buildInlineLinkFallback(
  message: string,
  commenterName: string | null | undefined,
  trackedLinks: WorkerTrackedLink[],
  bodyText: string
): string {
  const base =
    renderMessageWithTracking({ message, commenterName, trackedLinks }) ||
    bodyText;
  const extraUrls = trackedLinks.slice(1).map((link) => buildTrackedUrl(link.slug));
  return extraUrls.length > 0 ? `${base}\n${extraUrls.join("\n")}` : base;
}

/**
 * Send a message's files, one message each, in an open conversation. A file
 * that fails is logged and skipped: the text before it already went, and a
 * retry of the whole job would send that text twice.
 */
async function sendFiles(
  accessToken: string,
  instagramAccountId: string,
  userId: string,
  files: unknown,
  context: string
): Promise<number> {
  let sent = 0;
  for (const file of attachmentsOf(files)) {
    try {
      await sendAttachment(accessToken, instagramAccountId, userId, file);
      sent += 1;
    } catch (error) {
      console.log(`[DM Worker] File not sent in ${context} (${file.type} ${file.url}):`, formatError(error));
    }
  }
  return sent;
}

/** Payload of the button that fetches a comment campaign's files. */
export const FILES_PAYLOAD_PREFIX = "files:";
const DEFAULT_FILES_BUTTON = "Send it here";

/** A card or gallery after the link; best effort, like files. */
async function sendCardsIfAny(
  accessToken: string,
  instagramAccountId: string,
  userId: string,
  cards: unknown,
  context: string
): Promise<boolean> {
  const list = (Array.isArray(cards) ? (cards as Card[]) : []).filter((c) => c?.title?.trim());
  if (list.length === 0) return false;
  try {
    await sendCards(accessToken, instagramAccountId, userId, list);
    return true;
  } catch (error) {
    console.log(`[DM Worker] Cards not sent in ${context}:`, formatError(error));
    return false;
  }
}

/** The campaign's DM as of now: free (with {{left}}/{{deadline}} filled) or, once the window closed, the paid one. */
async function withFreeWindow<T extends FreeWindowCampaign & { id: string }>(campaign: T): Promise<T> {
  if (!hasFreeWindow(campaign)) return campaign;
  // shortcut: counts every sent DM of the campaign (opening DMs too), so a cap can close one claim early.
  const sent =
    campaign.freeClaimsCap == null
      ? 0
      : await prisma.dmLog.count({ where: { automationId: campaign.id, status: "SENT" } });
  return applyFreeWindow(campaign, sent);
}

/** A/B: the main DM or one of its versions, at random. Variant 0 is the main one. */
export function pickVariant<T extends { dmMessage: string; dmMessageVariants?: string[] | null }>(
  automation: T,
  random: () => number = Math.random
): { automation: T; variant: number } {
  const versions = [automation.dmMessage, ...(automation.dmMessageVariants ?? []).filter((v) => v.trim())];
  const variant = Math.min(versions.length - 1, Math.floor(random() * versions.length));
  return { automation: { ...automation, dmMessage: versions[variant] }, variant };
}

type SentCampaign = {
  id: string;
  workspaceId: string;
  name: string;
  instagramAccountId: string;
  addTags?: string[] | null;
  removeTags?: string[] | null;
  instagramAccount: { username?: string; outgoingWebhookUrl?: string | null };
};

/** After a DM went: tag the person. Never throws. */
async function afterSent(automation: SentCampaign, igsid: string) {
  try {
    if (automation.addTags?.length || automation.removeTags?.length) {
      await tagContact(automation.instagramAccountId, igsid, automation.addTags ?? [], undefined, automation.removeTags ?? []);
    }
  } catch (error) {
    console.log("[DM Worker] Tags not saved:", formatError(error));
  }
  // dm_sent is published by the event spine when the delivery log records the send (lib/spine/publish.ts).
}

type RevealAutomation = {
  dmMessage: string;
  dmAttachments?: unknown;
  dmCards?: unknown;
  linkButtonLabel: string | null;
  trackedLinks: WorkerTrackedLink[];
  instagramAccount: { instagramId: string };
};

/**
 * Deliver a campaign's reveal message as a direct message. Shared by the
 * button-tap (postback) path and the DM keyword-trigger path — both already
 * have an open conversation with the user, so neither uses a private reply.
 */
async function sendRevealDirectMessage(
  accessToken: string,
  automation: RevealAutomation,
  userId: string,
  commenterName: string | null,
  context: string
): Promise<void> {
  const igId = automation.instagramAccount.instagramId;
  await sendTypingOn(accessToken, igId, userId).catch(() => undefined);
  await sendRevealText(accessToken, automation, userId, commenterName, context);
  await sendFiles(accessToken, igId, userId, automation.dmAttachments, context);
  await sendCardsIfAny(accessToken, igId, userId, automation.dmCards, context);
}

async function sendRevealText(
  accessToken: string,
  automation: RevealAutomation,
  userId: string,
  commenterName: string | null,
  context: string
): Promise<void> {
  if (automation.trackedLinks.length === 0) {
    await sendDirectMessage(
      accessToken,
      automation.instagramAccount.instagramId,
      userId,
      renderMessageWithTracking({
        message: automation.dmMessage,
        commenterName,
        trackedLinks: automation.trackedLinks,
      })
    );
    return;
  }

  // Try button template first; if Meta rejects it, fall back to inline links.
  const bodyText =
    renderMessageWithoutLink({
      message: automation.dmMessage,
      commenterName,
    }) || "Here's your link:";
  const buttons = buildLinkButtons(
    automation.trackedLinks,
    automation.linkButtonLabel
  );

  try {
    await sendDirectMessageWithLinkButton(
      accessToken,
      automation.instagramAccount.instagramId,
      userId,
      bodyText,
      buttons
    );
  } catch (buttonError) {
    // A closed messaging window rejects the text retry too, so don't let it
    // overwrite the original error with a misleading one.
    if (!isTemplateRejection(buttonError)) throw buttonError;

    console.log(
      `[DM Worker] Button template rejected in ${context}, falling back to inline link:`,
      formatError(buttonError)
    );
    try {
      await sendDirectMessage(
        accessToken,
        automation.instagramAccount.instagramId,
        userId,
        buildInlineLinkFallback(
          automation.dmMessage,
          commenterName,
          automation.trackedLinks,
          bodyText
        )
      );
    } catch {
      throw buttonError;
    }
  }
}

type FollowUpStep = { delayMinutes: number; message: string; attachments?: unknown };
type QuickReplyOption = { title: string; reply: string; campaignId?: string };

type FlowAutomation = RevealAutomation & {
  id: string;
  workspaceId: string;
  instagramAccountId: string;
  followUpEnabled: boolean;
  followUpMessage: string | null;
  followUpDelayMinutes: number;
  quickReplyQuestion: string | null;
  quickReplies: unknown;
  leadCaptureEnabled: boolean;
  leadCaptureType: string;
  leadCapturePrompt: string | null;
  instagramAccount: {
    instagramId: string;
    username: string;
    leadEmailFromName: string | null;
    leadEmailLogoUrl: string | null;
    leadEmailColor: string | null;
  };
};

/**
 * What happens once the link is delivered in an open conversation: the
 * quick-reply question (if the campaign has one), then the first follow-up,
 * scheduled as its own delayed job.
 */
async function afterReveal(
  accessToken: string,
  automation: FlowAutomation,
  userId: string,
  commenterName: string | null
): Promise<void> {
  const options = (automation.quickReplies as QuickReplyOption[] | null) ?? [];
  if (automation.quickReplyQuestion?.trim() && options.length > 0) {
    try {
      await sendQuickReplies(
        accessToken,
        automation.instagramAccount.instagramId,
        userId,
        renderMessageWithoutLink({ message: automation.quickReplyQuestion, commenterName }),
        options.map((o, i) => ({ title: o.title, payload: `qr:${automation.id}:${i}` }))
      );
    } catch (error) {
      console.log("[DM Worker] Quick replies not sent:", formatError(error));
    }
  }
  if (automation.followUpEnabled && automation.followUpMessage?.trim()) {
    // The deterministic job id dedupes repeat taps to one sequence per person.
    await getDMQueue().add(
      FOLLOWUP_JOB_NAME,
      {
        instagramAccountId: automation.instagramAccount.instagramId,
        userId,
        automationId: automation.id,
        commenterName,
        step: 0,
        sentAfter: new Date().toISOString(),
      },
      {
        delay: Math.max(0, automation.followUpDelayMinutes ?? 0) * 60_000,
        jobId: `followup_${automation.id}_${userId}`,
      }
    );
  }
}

/**
 * Send the campaign's link, or, when it captures leads, ask for the email or
 * phone first; the answer comes back as a DM (see handleLeadAnswer).
 */
async function deliverOrAskForLead(
  accessToken: string,
  automation: FlowAutomation,
  userId: string,
  commenterName: string | null,
  context: string
): Promise<void> {
  if (automation.leadCaptureEnabled) {
    const kind = leadKindOf(automation.leadCaptureType);
    await sendDirectMessage(
      accessToken,
      automation.instagramAccount.instagramId,
      userId,
      renderMessageWithoutLink({
        message: automation.leadCapturePrompt || LEAD_PROMPT_DEFAULT[kind],
        commenterName,
      })
    );
    await setAwaitingLead(automation.instagramAccountId, userId, automation.id);
    return;
  }
  await sendRevealDirectMessage(accessToken, automation, userId, commenterName, context);
  await afterReveal(accessToken, automation, userId, commenterName);
}

const FLOW_INCLUDE = {
  instagramAccount: true,
  workspace: true,
  trackedLinks: {
    select: { slug: true, label: true, destinationUrl: true },
    orderBy: { createdAt: "asc" as const },
  },
};

/** They typed something while we wait for their email or phone. */
async function handleLeadAnswer(
  instagramAccountId: string,
  senderId: string,
  text: string,
  awaiting: AwaitingLead
): Promise<void> {
  const automation = await prisma.automation.findFirst({
    where: { id: awaiting.automationId, isActive: true },
    include: FLOW_INCLUDE,
  });
  if (!automation?.instagramAccount.accessToken) return;
  const accessToken = decryptToken(automation.instagramAccount.accessToken);
  const kind = leadKindOf(automation.leadCaptureType);
  const priorLog = await prisma.dmLog.findFirst({
    where: { automationId: automation.id, commenterId: senderId },
    select: { commenterName: true },
  });
  const commenterName = priorLog?.commenterName ?? null;
  const value = extractLead(kind, text);

  if (!value && awaiting.attempts < 1) {
    await sendDirectMessage(accessToken, instagramAccountId, senderId, LEAD_RETRY[kind]);
    await setAwaitingLead(automation.instagramAccountId, senderId, automation.id, awaiting.attempts + 1);
    return;
  }

  // Valid, or the second miss: never trap someone, send the link either way.
  await setAwaitingLead(automation.instagramAccountId, senderId, null);
  let leadId: string | null = null;
  if (value) {
    const lead = await prisma.lead.upsert({
      where: {
        instagramAccountId_igsid_kind_value: {
          instagramAccountId: automation.instagramAccountId,
          igsid: senderId,
          kind,
          value,
        },
      },
      create: {
        workspaceId: automation.workspaceId,
        instagramAccountId: automation.instagramAccountId,
        automationId: automation.id,
        igsid: senderId,
        username: commenterName,
        kind,
        value,
      },
      update: {},
    });
    leadId = lead.id;
    await tagContact(automation.instagramAccountId, senderId, automation.addTags ?? [], { [kind]: value }).catch(() => undefined);
    await pushLead({
      workspaceId: automation.workspaceId,
      instagramAccountRowId: automation.instagramAccountId,
      instagramUserId: automation.instagramAccount.instagramId,
      igsid: senderId,
      username: commenterName,
      kind,
      value,
      campaignName: automation.name,
    });
    // Recorded once per lead; the spine publishes lead.captured and lead_captured with the whole chain behind it.
    await settleSpine();
    await recordEvent({
      workspaceId: automation.workspaceId,
      type: "lead.captured",
      key: `lead:${lead.id}`,
      occurredAt: new Date(),
      actor: "person",
      origin: "worker",
      instagramAccountId: automation.instagramAccountId,
      automationId: automation.id,
      igsid: senderId,
      username: commenterName,
      ...(kind === "email" ? { email: value } : { phone: value }),
      data: { kind, value, lead_id: lead.id },
    });
  }

  const slipped = await issueSlip(automation, senderId);
  await sendRevealDirectMessage(accessToken, slipped, senderId, commenterName, "lead capture");
  await afterReveal(accessToken, slipped, senderId, commenterName);

  // The same link by email, in the account's look (Director, 17 Nov 2026).
  if (value && kind === "email" && leadId && automation.trackedLinks.length > 0) {
    const account = automation.instagramAccount;
    try {
      await sendLeadEmail({
        to: value,
        fromName: account.leadEmailFromName || `@${account.username}`,
        logoUrl: account.leadEmailLogoUrl,
        color: account.leadEmailColor,
        heading: "Here's what you asked for",
        body:
          renderMessageWithoutLink({ message: automation.dmMessage, commenterName }) ||
          "Thanks for reaching out on Instagram. Here is your link.",
        links: buildLinkButtons(automation.trackedLinks, automation.linkButtonLabel).map(
          (b) => ({ label: b.title, url: b.url })
        ),
        accountUsername: account.username,
      });
      await prisma.lead.update({ where: { id: leadId }, data: { emailSentAt: new Date() } });
    } catch (error) {
      await prisma.operationalEvent
        .create({
          data: {
            workspaceId: automation.workspaceId,
            source: "WORKER",
            level: "WARNING",
            message: `Lead email not sent: ${formatError(error)}`,
          },
        })
        .catch(() => {});
    }
  }
}

/** A quick-reply button was tapped: send the reply written for it. */
async function handleQuickReply(
  instagramAccountId: string,
  senderId: string,
  payload: string
): Promise<boolean> {
  const [, automationId, index] = payload.split(":");
  const automation = await prisma.automation.findFirst({
    where: { id: automationId, isActive: true },
    include: { instagramAccount: true },
  });
  const option = ((automation?.quickReplies as QuickReplyOption[] | null) ?? [])[Number(index)];
  if (
    !automation?.instagramAccount.accessToken ||
    automation.instagramAccount.instagramId !== instagramAccountId ||
    !option?.reply
  ) {
    return false;
  }
  const accessToken = decryptToken(automation.instagramAccount.accessToken);
  await sendDirectMessage(accessToken, instagramAccountId, senderId, option.reply);
  // "Start another campaign": the tap runs that campaign's DM in this open conversation.
  if (option.campaignId) {
    const next = await prisma.automation.findFirst({
      where: { id: option.campaignId, isActive: true, instagramAccountId: automation.instagramAccountId },
      include: FLOW_INCLUDE,
    });
    if (next) {
      const picked = await prepareForContact(pickVariant(await withCampaignEntitlements(await withFreeWindow(next))).automation, senderId);
      if (picked) await deliverOrAskForLead(accessToken, picked, senderId, null, "quick reply chain");
      await afterSent(next, senderId);
    }
  }
  return true;
}

type SmartAutomation = {
  id: string;
  workspaceId: string;
  instagramAccountId: string;
  keywords: string[];
  smartResourceDescription: string | null;
  smartApprovalFirstN: number;
  instagramAccount: {
    instagramId: string;
    brandVoice: string | null;
    smartProvider: string;
    smartDailyLimit: number;
  };
};

/**
 * Smart replies for one campaign and one comment. Returns the decision to act
 * on now, or null when there is nothing to send now (ignored, waiting for
 * approval, or already handled). Every decision is logged for the inbox.
 */
async function resolveSmartDecision(
  automation: SmartAutomation,
  comment: ProcessCommentJob
): Promise<SmartDecision | null | "retry"> {
  const key = {
    automationId_commentId: {
      automationId: automation.id,
      commentId: comment.commentId,
    },
  };
  const existing = await prisma.smartReply.findUnique({ where: key });
  if (existing) {
    // Approved in the inbox: act on exactly what was approved.
    if (existing.status !== "APPROVED") return null;
    return {
      category: existing.category as SmartDecision["category"],
      ignore: false,
      sendResource: existing.sendResource,
      publicReply: existing.publicReply,
      dmOpener: existing.dmOpener,
      source: existing.source as SmartDecision["source"],
      provider: (existing.provider as SmartDecision["provider"]) ?? null,
      matchedKeyword: null,
    };
  }

  const recent = await prisma.smartReply.findMany({
    where: {
      instagramAccountId: automation.instagramAccountId,
      publicReply: { not: null },
    },
    orderBy: { createdAt: "desc" },
    take: 8,
    select: { publicReply: true },
  });

  const decision = await decideSmartReply(
    {
      commentText: comment.commentText,
      commenterName: comment.commenterName,
      keywords: automation.keywords,
      igUserId: automation.instagramAccount.instagramId,
      brandVoice: automation.instagramAccount.brandVoice,
      ...(await personContext(automation.workspaceId, automation.instagramAccountId, comment.commenterId).then((p) => ({ accountName: p.accountName, personBrief: p.brief }))),
      resourceDescription: automation.smartResourceDescription,
      recentReplies: recent.map((r) => r.publicReply as string),
      provider: automation.instagramAccount.smartProvider,
      dailyLimit: automation.instagramAccount.smartDailyLimit,
    },
    redisSmartStore
  );

  // Every Gemini key is out (429s): a comment with no keyword gets nothing
  // canned. Nothing is recorded, so the retry asks the model afresh.
  if (decision.source === "fallback" && decision.note?.startsWith("model unavailable") && !decision.sendResource) {
    return "retry";
  }

  // Only words the model wrote need a human's yes; the keyword-alone and
  // fallback paths are the campaign's own approved templates.
  const modelWritten = decision.source === "model" || decision.source === "cache";
  let status: "IGNORED" | "PENDING_APPROVAL" | "SENT" = decision.ignore
    ? "IGNORED"
    : "SENT";
  if (!decision.ignore && modelWritten && automation.smartApprovalFirstN > 0) {
    const approved = await prisma.smartReply.count({
      where: { automationId: automation.id, approvedAt: { not: null } },
    });
    if (approved < automation.smartApprovalFirstN) status = "PENDING_APPROVAL";
  }

  await prisma.smartReply.create({
    data: {
      workspaceId: automation.workspaceId,
      instagramAccountId: automation.instagramAccountId,
      automationId: automation.id,
      commentId: comment.commentId,
      mediaId: comment.mediaId,
      commenterId: comment.commenterId,
      commenterName: comment.commenterName ?? null,
      commentText: comment.commentText,
      category: decision.category,
      source: decision.source,
      provider: decision.provider,
      publicReply: decision.publicReply,
      dmOpener: decision.dmOpener,
      sendResource: decision.sendResource,
      status,
      note: decision.note ?? null,
    },
  });

  return status === "SENT" ? decision : null;
}

function withOpener(opener: string | null | undefined, text: string): string {
  return opener ? `${opener}\n\n${text}` : text;
}

async function processComment(job: Job<ProcessCommentJob>): Promise<void> {
  const {
    instagramAccountId,
    commentId,
    commentText,
    commenterId,
    commenterName,
    mediaId,
    originalMediaId,
  } = job.data;
  const requeueAttempt = job.data.requeueAttempt ?? 0;

  // Every comment is recorded with its post, matched or not: it is the top of the funnel.
  const seenOn = await prisma.instagramAccount.findUnique({
    where: { instagramId: instagramAccountId },
    select: { id: true, workspaceId: true, accessToken: true },
  });
  if (seenOn) {
    const post = seenOn.accessToken
      ? await mediaInfo(decryptToken(seenOn.accessToken), mediaId).catch(() => ({ caption: "", permalink: "", timestamp: "" }))
      : { caption: "", permalink: "", timestamp: "" };
    await recordEvent({
      workspaceId: seenOn.workspaceId,
      type: "comment.received",
      key: `comment:${commentId}`,
      occurredAt: job.data.firstSeenAt ? new Date(job.data.firstSeenAt) : new Date(job.timestamp ?? Date.now()),
      actor: "person",
      origin: job.data.source === "POLLING" ? "meta.poll" : "meta.webhook",
      instagramAccountId: seenOn.id,
      igsid: commenterId,
      username: commenterName ?? null,
      mediaId: originalMediaId ?? mediaId,
      mediaKind: mediaKindOf(post.permalink, job.data.live),
      mediaPermalink: post.permalink || null,
      data: { comment_id: commentId, comment_text: commentText, ...(originalMediaId ? { ad_media_id: mediaId } : {}) },
    });
  }

  // The owner is talking to this person by hand: stay out of it.
  if (await isAutomationPaused(instagramAccountId, commenterId)) return;

  // Posts the owner answers by hand are never touched, whatever campaign would match.
  const owner = await prisma.instagramAccount.findUnique({
    where: { instagramId: instagramAccountId },
    select: { accessToken: true, excludedPostCodes: true },
  });
  if (owner?.excludedPostCodes?.length && owner.accessToken) {
    const { permalink } = await mediaInfo(decryptToken(owner.accessToken), mediaId);
    if (isExcludedPost(permalink, owner.excludedPostCodes)) return;
    if (!permalink) console.log(`[DM Worker] Could not read the permalink of ${mediaId}; exclusions not checked`);
  }

  const automations = await prisma.automation.findMany({
    where: {
      // Match campaigns bound to this specific post, plus any-post campaigns.
      // A comment left on an ad carries the ad's own media id, while the
      // campaign is bound to the post the ad was created from, so both ids
      // have to be considered or the comment is dropped without a trace.
      // A Live has no post to bind to ahead of time: Live campaigns take any Live.
      ...(job.data.live
        ? { liveCommentsEnabled: true }
        : {
            OR: [
              { postId: mediaId },
              ...(originalMediaId ? [{ postId: originalMediaId }] : []),
              { matchAnyPost: true },
            ],
          }),
      isActive: true,
      instagramAccount: {
        instagramId: instagramAccountId,
      },
    },
    include: {
      instagramAccount: true,
      workspace: true,
      trackedLinks: {
        select: {
          slug: true,
          label: true,
          destinationUrl: true,
        },
        orderBy: { createdAt: "asc" },
      },
    },
    orderBy: { createdAt: "asc" },
  });

  // The account-wide engagement campaign (smart replies, no keywords) goes last
  // and stays quiet on a comment another campaign already answered.
  automations.sort((a, b) => Number(isEngagement(a)) - Number(isEngagement(b)));
  let handled = false;

  // One keyword campaign answers a comment (lib/smart/one-answer.ts): a keyword
  // hit beats a model's reading, the earliest keyword wins; with no keyword, the
  // smart campaigns' classifications pick one. The engagement campaign still goes last.
  const fitting = [];
  for (const campaign of automations) {
    if (!(await postFitsCampaign(campaign, mediaId))) continue;
    const { automation: picked, variant } = pickVariant(await withCampaignEntitlements(await withFreeWindow(campaign)));
    fitting.push({ picked, variant, hitAt: isEngagement(picked) ? null : keywordHitAt(commentText, picked) });
  }
  const keywordCampaigns = fitting.filter((f) => !isEngagement(f.picked));
  const engagement = fitting.filter((f) => isEngagement(f.picked));
  const decided = new Map<string, SmartDecision>();
  let chosen = earliestHit(keywordCampaigns.map((f) => f.hitAt));
  if (chosen === -1) {
    const asked = keywordCampaigns.filter((f) => f.picked.smartRepliesEnabled && !f.picked.matchAnyWord);
    const decisions: (SmartDecision | null | "retry")[] = [];
    for (const f of asked) decisions.push(await resolveSmartDecision(f.picked, job.data));
    // The model was out for every one of them: ask again later. Out for some: the others decide.
    if (decisions.length && decisions.every((d) => d === "retry")) {
      await scheduleSmartRetry(job);
      return;
    }
    const best = bestSmart(decisions.map((d) => (d === "retry" ? null : d)));
    if (best !== -1) {
      decided.set(asked[best].picked.id, decisions[best] as SmartDecision);
      chosen = keywordCampaigns.indexOf(asked[best]);
    }
    // The other smart campaigns' decisions stay in the inbox, marked, so none can be approved into a second answer.
    const losers = asked.filter((_, i) => i !== best).map((f) => f.picked.id);
    if (best !== -1 && losers.length) {
      await prisma.smartReply.updateMany({
        where: { commentId, automationId: { in: losers }, status: { in: ["SENT", "PENDING_APPROVAL"] } },
        data: { status: "IGNORED", note: "another campaign answers this comment" },
      });
    }
  }
  if (chosen !== -1) {
    for (const [i, f] of keywordCampaigns.entries()) {
      if (i !== chosen && f.hitAt !== null) {
        console.log(`[DM Worker] Comment ${commentId}: campaign ${f.picked.id} matched too; ${keywordCampaigns[chosen].picked.id} answers it`);
      }
    }
  }

  for (const { picked, variant } of [...(chosen === -1 ? [] : [keywordCampaigns[chosen]]), ...engagement]) {
    if (handled && isEngagement(picked)) continue;
    // "Any word" campaigns fire on every comment; otherwise require a keyword hit.
    const matchResult = picked.matchAnyWord
      ? { matched: true, matchedKeyword: null }
      : matchKeywords(
          commentText,
          picked.keywords,
          picked.wholeWordMatch
        );

    // Smart replies read every comment on the campaign's posts, not just exact
    // keyword hits; without them, no keyword means no action, as before.
    let smart: SmartDecision | null = null;
    if (picked.smartRepliesEnabled && !picked.matchAnyWord) {
      const resolved = decided.get(picked.id) ?? (await resolveSmartDecision(picked, job.data));
      if (resolved === "retry") {
        await scheduleSmartRetry(job);
        continue;
      }
      smart = resolved;
      if (!smart) continue;
      if (smart.matchedKeyword) matchResult.matchedKeyword = smart.matchedKeyword;
    } else if (!matchResult.matched) {
      continue;
    }
    handled = true;

    // Condition, HTTP step and {field.x}/{bot.x} for this person.
    const automation = await prepareForContact(picked, commenterId);
    if (!automation) continue;

    const existingLog = await prisma.dmLog.findUnique({
      where: {
        automationId_commentId: {
          automationId: automation.id,
          commentId,
        },
      },
    });

    const alreadyDmd = existingLog?.status === "SENT";
    const alreadyPublicReplied = Boolean(existingLog?.publicReplySentAt);
    const needsDm = !alreadyDmd;

    // Skip only when there is genuinely nothing left to do. A comment whose DM
    // already sent but whose public reply never posted (e.g. it hit a rate
    // limit) must still come back so the public reply can be retried.
    if (existingLog?.status === "SKIPPED_PLAN_LIMIT") continue;
    if (alreadyDmd && (alreadyPublicReplied || !automation.publicReplyEnabled)) {
      continue;
    }

    if (!automation.instagramAccount.accessToken) {
      await prisma.dmLog.upsert({
        where: {
          automationId_commentId: {
            automationId: automation.id,
            commentId,
          },
        },
        create: {
          workspaceId: automation.workspaceId,
          automationId: automation.id,
          instagramAccountId: automation.instagramAccountId,
          commenterId,
          commenterName,
          commentText,
          commentId,
          matchedKeyword: matchResult.matchedKeyword,
          status: "FAILED",
          errorMessage: "No Instagram access token available",
        },
        update: {
          status: "FAILED",
          errorMessage: "No Instagram access token available",
        },
      });
      continue;
    }

    let accessToken: string;
    try {
      accessToken = decryptToken(automation.instagramAccount.accessToken);
    } catch {
      await prisma.dmLog.upsert({
        where: {
          automationId_commentId: {
            automationId: automation.id,
            commentId,
          },
        },
        create: {
          workspaceId: automation.workspaceId,
          automationId: automation.id,
          instagramAccountId: automation.instagramAccountId,
          commenterId,
          commenterName,
          commentText,
          commentId,
          matchedKeyword: matchResult.matchedKeyword,
          status: "FAILED",
          errorMessage: "Failed to decrypt Instagram access token",
        },
        update: {
          status: "FAILED",
          errorMessage: "Failed to decrypt Instagram access token",
        },
      });
      continue;
    }

    // Ensure a log row exists before the public reply leg (which updates it).
    // Only (re)set PENDING when the DM will actually be attempted, so a prior
    // SENT is never clobbered while we come back just to retry the public reply.
    if (!existingLog) {
      await prisma.dmLog.create({
        data: {
          workspaceId: automation.workspaceId,
          automationId: automation.id,
          instagramAccountId: automation.instagramAccountId,
          commenterId,
          commenterName,
          commentText,
          commentId,
          matchedKeyword: matchResult.matchedKeyword,
          status: "PENDING",
          attempts: job.attemptsMade + 1,
        },
      });
    } else if (needsDm) {
      await prisma.dmLog.update({
        where: {
          automationId_commentId: { automationId: automation.id, commentId },
        },
        data: {
          status: "PENDING",
          attempts: job.attemptsMade + 1,
          matchedKeyword: matchResult.matchedKeyword,
          errorMessage: null,
        },
      });
    }

    // Public reply leg — decoupled from the DM and posted first so a DM failure
    // (e.g. a non-follower whose messaging is restricted) never suppresses it.
    // Idempotent across retries via publicReplySentAt.
    const replyPool =
      automation.publicReplyMessages.length > 0
        ? automation.publicReplyMessages
        : automation.publicReplyMessage
          ? [automation.publicReplyMessage]
          : [];
    if (
      ((automation.publicReplyEnabled && replyPool.length > 0) ||
        Boolean(smart?.publicReply)) &&
      !existingLog?.publicReplySentAt
    ) {
      try {
        const chosen =
          smart?.publicReply ??
          (await choosePublicReply(automation, replyPool, accessToken, { mediaId, commentText, commenterName, commenterId }));
        if (!chosen) throw new Error("No public reply to send");
        const publicReply = renderMessageWithTracking({
          message: chosen,
          commenterName,
          trackedLinks: automation.trackedLinks,
        });
        await sendCommentReply(accessToken, commentId, publicReply);
        await prisma.dmLog.update({
          where: {
            automationId_commentId: { automationId: automation.id, commentId },
          },
          data: { publicReplySentAt: new Date(), publicReplyError: null, publicReplyText: publicReply },
        });
      } catch (error) {
        console.error(
          "[DM Worker] Public comment reply failed:",
          formatError(error)
        );
        await prisma.dmLog
          .update({
            where: {
              automationId_commentId: { automationId: automation.id, commentId },
            },
            data: { publicReplyError: formatError(error) },
          })
          .catch(() => {});
      }
    }

    // DM already sent on an earlier pass; the public reply retry above was all
    // this run needed. Don't re-send the DM.
    if (!needsDm) continue;

    // A Smart reply to a question or a comment with no keyword is public only.
    if (smart && !smart.sendResource) {
      await prisma.dmLog.update({
        where: {
          automationId_commentId: { automationId: automation.id, commentId },
        },
        data: {
          status: "SKIPPED_NO_MATCH",
          errorMessage: `Smart reply (${smart.category}): public reply only, no DM`,
        },
      });
      continue;
    }

    // Meta allows exactly ONE private reply per comment, ever — across every
    // campaign. When several campaigns match the same comment (duplicated
    // campaigns, or an any-post campaign overlapping a post-specific one), only
    // the first can deliver; the rest would fail with "The comment is invalid
    // for a private reply". Skip them explicitly instead of burning an API call
    // and logging a failure the user can do nothing about. The public reply
    // above still goes out per campaign — only the DM leg is deduped.
    const privateReplyUsedBy = await prisma.dmLog.findFirst({
      where: {
        commentId,
        status: "SENT",
        automationId: { not: automation.id },
      },
      select: { automation: { select: { name: true } } },
    });
    if (privateReplyUsedBy) {
      await prisma.dmLog.update({
        where: {
          automationId_commentId: { automationId: automation.id, commentId },
        },
        data: {
          status: "SKIPPED_DEDUP",
          matchedKeyword: matchResult.matchedKeyword,
          errorMessage: `Another campaign (${privateReplyUsedBy.automation?.name ?? "unknown"}) already sent the one private reply Instagram allows for this comment`,
        },
      });
      continue;
    }

    const usage = await reserveWorkspaceDMSend(automation.workspaceId);
    if (!usage.allowed) {
      await prisma.dmLog.update({
        where: {
          automationId_commentId: {
            automationId: automation.id,
            commentId,
          },
        },
        data: {
          status: "SKIPPED_PLAN_LIMIT",
          matchedKeyword: matchResult.matchedKeyword,
          errorMessage: `Monthly DM limit reached (${usage.limit})`,
        },
      });
      continue;
    }

    let rateLimit;
    try {
      rateLimit = await reserveDMSlot(instagramAccountId, requeueAttempt);
    } catch (error) {
      await releaseWorkspaceDMReservation(
        automation.workspaceId,
        usage.periodStart
      );
      await prisma.dmLog.update({
        where: {
          automationId_commentId: {
            automationId: automation.id,
            commentId,
          },
        },
        data: {
          status: "FAILED",
          attempts: job.attemptsMade + 1,
          errorMessage: formatError(error),
        },
      });
      throw error;
    }

    if (!rateLimit.allowed) {
      await releaseWorkspaceDMReservation(
        automation.workspaceId,
        usage.periodStart
      );

      if (rateLimit.shouldSkip) {
        await prisma.dmLog.update({
          where: {
            automationId_commentId: {
              automationId: automation.id,
              commentId,
            },
          },
          data: {
            status: "SKIPPED_RATE_LIMIT",
            matchedKeyword: matchResult.matchedKeyword,
            errorMessage: "Hourly Instagram DM rate limit reached",
          },
        });
        continue;
      }

      if (rateLimit.shouldRequeue) {
        await prisma.dmLog.update({
          where: {
            automationId_commentId: {
              automationId: automation.id,
              commentId,
            },
          },
          data: {
            status: "PENDING",
            matchedKeyword: matchResult.matchedKeyword,
            errorMessage: "Hourly rate limit hit; retry scheduled",
          },
        });

        await getDMQueue().add(
          "process-comment",
          {
            ...job.data,
            requeueAttempt: requeueAttempt + 1,
          },
          {
            delay: rateLimit.requeueDelayMs,
            jobId: `comment_${instagramAccountId}_${commentId}_retry_${requeueAttempt + 1}`,
          }
        );
        continue;
      }
    }

    // With an opening DM, the private reply is a button message; tapping it
    // fires a postback that delivers the reveal (see processPostback). Without
    // one, we send the reveal text directly as today.
    const useOpeningDm =
      automation.openingDmEnabled &&
      Boolean(automation.openingDmMessage) &&
      Boolean(automation.openingDmButtonLabel);

    // Follow-gating: the link is revealed only after a follow. When an opening
    // DM is enabled it comes FIRST, and its button routes into the follow check
    // (opening DM → follow gate → link). Without an opening DM, we check follow
    // status at comment time: confirmed followers get the link now, everyone
    // else gets the "follow me first" prompt (re-verified on tap).
    const hasCards = Array.isArray(automation.dmCards) && automation.dmCards.length > 0;
    const filesButton =
      attachmentsOf(automation.dmAttachments).length > 0 || hasCards
        ? {
            title: automation.attachmentButtonLabel?.trim() || DEFAULT_FILES_BUTTON,
            payload: `${FILES_PAYLOAD_PREFIX}${automation.id}`,
          }
        : null;

    let sendFollowPrompt = false;
    if (automation.requireFollow && !useOpeningDm) {
      const alreadyFollows = await followStatus(automation, accessToken, commenterId);
      sendFollowPrompt = alreadyFollows !== true;
    }

    try {
      if (useOpeningDm) {
        const openingText = withOpener(
          smart?.dmOpener,
          renderMessageWithTracking({
            message: automation.openingDmMessage as string,
            commenterName,
            trackedLinks: [],
          })
        );
        await sendPrivateReplyWithButton(
          accessToken,
          automation.instagramAccount.instagramId,
          commentId,
          openingText,
          automation.openingDmButtonLabel as string,
          automation.requireFollow
            ? `followcheck:${automation.id}`
            : `reveal:${automation.id}`
        );
      } else if (sendFollowPrompt) {
        const promptText = renderMessageWithoutLink({
          message:
            automation.followPromptMessage ||
            "one quick thing before i send it: follow the account, then tap the button and the link is yours",
          commenterName,
        });
        await sendPrivateReplyWithButton(
          accessToken,
          automation.instagramAccount.instagramId,
          commentId,
          promptText,
          automation.followPromptButtonLabel || "i'm following",
          `followcheck:${automation.id}`
        );
      } else if (automation.leadCaptureEnabled) {
        // Ask for the email or phone in the one private reply; their answer
        // opens the conversation and the link follows (handleLeadAnswer).
        const kind = leadKindOf(automation.leadCaptureType);
        await sendPrivateReply(
          accessToken,
          automation.instagramAccount.instagramId,
          commentId,
          withOpener(
            smart?.dmOpener,
            renderMessageWithoutLink({
              message: automation.leadCapturePrompt || LEAD_PROMPT_DEFAULT[kind],
              commenterName,
            })
          )
        );
        await setAwaitingLead(automation.instagramAccountId, commenterId, automation.id);
      } else if (automation.trackedLinks.length > 0) {
        // Try button template first; if Meta rejects it, fall back to inline links.
        const bodyText = withOpener(
          smart?.dmOpener,
          renderMessageWithoutLink({
            message: automation.dmMessage,
            commenterName,
          }) || "Here's your link:"
        );
        const buttons: LinkButton[] = buildLinkButtons(
          automation.trackedLinks,
          automation.linkButtonLabel
        );
        // Files can't ride a private reply; a button fetches them (Meta's limit is 3 buttons).
        if (filesButton) buttons.splice(2, Infinity, filesButton);

        try {
          await sendPrivateReplyWithLinkButton(
            accessToken,
            automation.instagramAccount.instagramId,
            commentId,
            bodyText,
            buttons
          );
        } catch (buttonError) {
          // Only a template rejection is worth retrying as text. Anything else
          // (closed window, comment already replied to) fails the same way and
          // would replace the real error with a misleading one.
          if (!isTemplateRejection(buttonError)) throw buttonError;

          console.log(
            "[DM Worker] Button template rejected, falling back to inline link:",
            formatError(buttonError)
          );
          const fallbackMessage = buildInlineLinkFallback(
            automation.dmMessage,
            commenterName,
            automation.trackedLinks,
            bodyText
          );
          try {
            await sendPrivateReply(
              accessToken,
              automation.instagramAccount.instagramId,
              commentId,
              fallbackMessage
            );
          } catch {
            // The first attempt consumed the comment's single private reply, so
            // this one reports "invalid for a private reply" no matter what the
            // underlying problem was. Surface the original rejection instead.
            throw buttonError;
          }
        }
      } else {
        const dmMessage = withOpener(
          smart?.dmOpener,
          renderMessageWithTracking({
            message: automation.dmMessage,
            commenterName,
            trackedLinks: automation.trackedLinks,
          })
        );
        if (filesButton) {
          await sendPrivateReplyWithButton(
            accessToken,
            automation.instagramAccount.instagramId,
            commentId,
            dmMessage,
            filesButton.title,
            filesButton.payload
          );
        } else {
          await sendPrivateReply(
            accessToken,
            automation.instagramAccount.instagramId,
            commentId,
            dmMessage
          );
        }
      }

      await prisma.dmLog.update({
        where: {
          automationId_commentId: {
            automationId: automation.id,
            commentId,
          },
        },
        data: {
          status: "SENT",
          dmSentAt: new Date(),
          errorMessage: null,
          variant,
        },
      });
      await afterSent(automation, commenterId);
    } catch (error) {
      await releaseWorkspaceDMReservation(
        automation.workspaceId,
        usage.periodStart
      );

      await prisma.dmLog.update({
        where: {
          automationId_commentId: {
            automationId: automation.id,
            commentId,
          },
        },
        data: {
          status: "FAILED",
          attempts: job.attemptsMade + 1,
          errorMessage: formatError(error),
        },
      });
      throw error;
    }
  }
}

/**
 * Deliver the reveal message after a user taps an opening DM's button.
 * The postback payload is `reveal:<automationId>`; the sender is the user's
 * IGSID (same id as their comment author id), which we DM directly.
 */
type IceBreaker = { question: string; answer: string };

/** Someone tapped one of the account's ice-breaker questions: send its answer. */
async function answerIceBreaker(
  instagramAccountId: string,
  userId: string,
  payload: string
): Promise<void> {
  const index = Number(payload.slice("icebreaker:".length));
  const account = await prisma.instagramAccount.findUnique({
    where: { instagramId: instagramAccountId },
    select: { accessToken: true, iceBreakers: true },
  });
  const item = (account?.iceBreakers as IceBreaker[] | undefined)?.[index];
  if (!account?.accessToken || !item?.answer?.trim()) return;
  await sendDirectMessage(
    decryptToken(account.accessToken),
    instagramAccountId,
    userId,
    item.answer.trim()
  );
}

/** A tap on a DM menu item that answers in the chat. */
async function answerMenuItem(instagramAccountId: string, userId: string, payload: string): Promise<void> {
  const index = Number(payload.slice("menu:".length));
  const account = await prisma.instagramAccount.findUnique({
    where: { instagramId: instagramAccountId },
    select: { accessToken: true, persistentMenu: true },
  });
  const item = (account?.persistentMenu as { answer?: string }[] | undefined)?.[index];
  if (!account?.accessToken || !item?.answer?.trim()) return;
  await sendDirectMessage(decryptToken(account.accessToken), instagramAccountId, userId, item.answer.trim());
}

/** First DM from someone new, and no campaign answered it: say hello once. */
async function sendWelcome(instagramAccountId: string, userId: string): Promise<void> {
  const account = await prisma.instagramAccount.findUnique({
    where: { instagramId: instagramAccountId },
    select: { accessToken: true, welcomeMessageEnabled: true, welcomeMessage: true },
  });
  const text = account?.welcomeMessage?.trim();
  if (!account?.accessToken || !account.welcomeMessageEnabled || !text) return;
  try {
    await sendDirectMessage(
      decryptToken(account.accessToken),
      instagramAccountId,
      userId,
      text
    );
  } catch (error) {
    console.log("[DM Worker] Welcome message not sent:", formatError(error));
  }
}

/**
 * A message no campaign answered: lib/smart/dm-answer.ts sorts it and writes
 * the reply. Feedback and anything a person must handle go out as webhook
 * events (dm_feedback, dm_escalation) for the owner's tools to relay.
 * Returns true when it handled the message (replied, or chose silence for spam).
 */
async function sendSmartDmAnswer(instagramAccountId: string, userId: string, text: string, messageId?: string): Promise<boolean> {
  const account = await prisma.instagramAccount.findUnique({
    where: { instagramId: instagramAccountId },
    select: {
      id: true,
      accessToken: true,
      name: true,
      username: true,
      brandVoice: true,
      escalationReply: true,
      smartDmAnswersEnabled: true,
      workspaceId: true,
      outgoingWebhookUrl: true,
    },
  });
  if (!account?.smartDmAnswersEnabled || !account.accessToken) return false;
  if (!(await workspaceHas(account.workspaceId, "smart_replies"))) return false;
  const brand = account.name?.trim() || `@${account.username}`;
  // The person record, as this account saw it: the thread both ways, what we sent, what they did, what is remembered.
  const record = await loadRecord({ workspaceId: account.workspaceId, instagramAccountId: account.id, igsid: userId }).catch((error: unknown) => {
    console.log("[DM Worker] Person record not read:", formatError(error));
    return null;
  });
  const context = record ? assemble(record, text) : null;
  const recent = (record?.events ?? []).filter((e) => e.type === "message.sent").map((e) => String((e.data as { text?: string }).text ?? "")).slice(-10);
  const eventKey = messageId ? `msg:${messageId}` : null;
  const personId = record?.personId ?? null;
  // What the account knows, the procedures it follows, the tools it may ask for: all its own, nothing from another account.
  const brain = await accountBrain(account, text, { personId, igsid: userId, username: record?.username ?? null, eventKey, dryRun: false });
  let decision: Awaited<ReturnType<typeof decideDm>> = null;
  try {
    decision = await decideDm({
      text,
      brand,
      brandVoice: account.brandVoice,
      ...brain,
      recent,
      context,
      style: (["partial", "hold", "handoff"].includes(account.escalationReply) ? account.escalationReply : "partial") as EscalationStyle,
    });
  } catch (error) {
    console.log("[DM Worker] DM decision failed:", formatError(error));
  }
  // Every decision is logged, answered or not, with the rows it read.
  await prisma.operationalEvent
    .create({
      data: {
        workspaceId: account.workspaceId,
        source: "WORKER",
        level: decision?.escalate ? "WARNING" : "INFO",
        message: `DM ${decision?.category ?? "undecided"}: ${decision?.reply ? "answered" : "no reply"}${decision?.escalate ? `, owner asked (${decision.escalate.reason})` : ""}`,
        payload: { instagramAccountId, userId, message: text.slice(0, 1000), decision, context: context ? { used: context.used, dropped: context.dropped } : null },
      },
    })
    .catch(() => undefined);
  if (!decision) return false;
  if (decision.category === "spam") return true;

  // What they said about themselves goes through the write door, as notes on this person only.
  if (personId && decision.facts?.length) {
    const evidence = eventKey
      ? await prisma.journeyEvent.findUnique({ where: { workspaceId_key: { workspaceId: account.workspaceId, key: eventKey } }, select: { id: true } })
      : null;
    for (const f of decision.facts) {
      await writeMemory({
        workspaceId: account.workspaceId,
        instagramAccountId: account.id,
        personId,
        kind: f.kind,
        statement: f.statement,
        quote: f.quote,
        sourceText: text,
        actorChain: modelChain(account.id),
        principal: { kind: "person", ref: personId },
        producer: { provider: "slipnote", model: null, promptVersion: PROMPT_VERSION },
        // The turn read this account's record, its own knowledge and the person's message; a tool's output is outside content, so its rows wait for the owner (the door's fence).
        chainOfRead: [
          { kind: "customer-message", ref: eventKey ?? "unknown" },
          ...(decision.evidence?.tools ?? []).filter((t) => t.status === "ok").map((t) => ({ kind: "outside-web", ref: `tool:${t.tool}` })),
        ],
        evidenceRefs: evidence ? [evidence.id] : [],
      }).catch((error: unknown) => console.log("[DM Worker] Memory not written:", formatError(error)));
    }
  }

  let sent: string | null = null;
  if (decision.reply) {
    try {
      await sendDirectMessage(decryptToken(account.accessToken), instagramAccountId, userId, decision.reply);
      sent = decision.reply;
      await recordEvent({
        workspaceId: account.workspaceId,
        type: "message.sent",
        key: `${eventKey ?? `dm:${userId}:${Date.now()}`}:answer`,
        occurredAt: new Date(),
        actor: "agent:slipnote-dm",
        origin: "worker",
        instagramAccountId: account.id,
        igsid: userId,
        personId,
        parentKey: eventKey,
        standalone: true,
        data: {
          text: decision.reply,
          by: "model",
          category: decision.category,
          learned_from: decision.learnedFrom ?? null,
          // The action record's evidence (SDTS V5 5.4 item 20): which source and version, which skills, which tools.
          evidence: decision.evidence ?? null,
          actor_chain: modelChain(account.id),
          principal: accountPrincipal(account.id),
          producer: { provider: "slipnote", model: null, promptVersion: PROMPT_VERSION },
        },
      });
    } catch (error) {
      console.log("[DM Worker] DM answer not sent:", formatError(error));
    }
  }
  if (decision.escalate) {
    await openEscalation({
      workspaceId: account.workspaceId,
      account: { id: account.id, username: account.username, name: account.name, outgoingWebhookUrl: account.outgoingWebhookUrl },
      igsid: userId,
      username: record?.username ?? null,
      personId,
      eventKey,
      message: text,
      reason: decision.escalate.reason,
      ownerQuestion: decision.escalate.ownerQuestion,
      draft: decision.escalate.draft,
      sentMeanwhile: sent,
      context: context?.used ?? { events: [], memory: [] },
      receivedAt: new Date(),
    }).catch((error: unknown) => console.log("[DM Worker] Escalation not opened:", formatError(error)));
    // Held for the owner: the default reply must not go out in its place.
    return true;
  }
  if (decision.category === "feedback") {
    await emitEvent(account.outgoingWebhookUrl, {
      event: "dm_feedback",
      account: account.username,
      campaignId: "",
      campaignName: "",
      contactId: userId,
      username: record?.username ?? null,
      data: { message: text.slice(0, 2000), reply: decision.reply },
    }, account.workspaceId);
  }
  return Boolean(sent);
}

/** Someone who wrote before sends something no campaign answers: once a day at most. */
async function sendDefaultReply(instagramAccountId: string, userId: string): Promise<void> {
  const account = await prisma.instagramAccount.findUnique({
    where: { instagramId: instagramAccountId },
    select: { id: true, accessToken: true, defaultReplyMessage: true },
  });
  const text = account?.defaultReplyMessage?.trim();
  if (!account?.accessToken || !text) return;
  const where = { instagramAccountId_igsid: { instagramAccountId: account.id, igsid: userId } };
  const contact = await prisma.contact.findUnique({ where, select: { lastDefaultReplyAt: true } });
  if (contact?.lastDefaultReplyAt && Date.now() - contact.lastDefaultReplyAt.getTime() < 24 * 3600_000) return;
  try {
    await sendDirectMessage(decryptToken(account.accessToken), instagramAccountId, userId, text);
    await prisma.contact.update({ where, data: { lastDefaultReplyAt: new Date() } });
  } catch (error) {
    console.log("[DM Worker] Default reply not sent:", formatError(error));
  }
}

async function processPostback(job: Job<ProcessPostbackJob>): Promise<void> {
  const { instagramAccountId, userId, payload, fallback } = job.data;

  // A tap is the person acting, so it opens the window; a read fallback is not.
  if (!fallback) await recordInbound(instagramAccountId, userId);
  if (await isAutomationPaused(instagramAccountId, userId)) return;

  if (payload.startsWith("icebreaker:")) {
    await answerIceBreaker(instagramAccountId, userId, payload);
    return;
  }
  if (payload.startsWith("menu:")) {
    await answerMenuItem(instagramAccountId, userId, payload);
    return;
  }

  if (payload.startsWith(FILES_PAYLOAD_PREFIX)) {
    if (!fallback) await answerFilesTap(instagramAccountId, userId, payload.slice(FILES_PAYLOAD_PREFIX.length));
    return;
  }

  const isFollowCheck = payload.startsWith("followcheck:");
  if (!isFollowCheck && !payload.startsWith("reveal:")) return;
  const automationId = payload.slice(
    isFollowCheck ? "followcheck:".length : "reveal:".length
  );

  const automation = await prisma.automation.findFirst({
    where: { id: automationId, isActive: true },
    include: {
      instagramAccount: true,
      workspace: true,
      trackedLinks: {
        select: { slug: true, label: true, destinationUrl: true },
        orderBy: { createdAt: "asc" },
      },
    },
  });

  if (
    !automation ||
    automation.instagramAccount.instagramId !== instagramAccountId ||
    !automation.instagramAccount.accessToken
  ) {
    return;
  }

  // Duplicate sends are enabled: every button tap re-sends the reveal
  // instead of only firing once per person.
  const dedupeId = `reveal:${userId}`;

  if (fallback) {
    const existingReveal = await prisma.dmLog.findUnique({
      where: {
        automationId_commentId: {
          automationId: automation.id,
          commentId: dedupeId,
        },
      },
    });
    if (existingReveal?.status === "SENT") return;
  }

  // Personalize {username} from the opening DM log for this user, if present.
  const openingLog = await prisma.dmLog.findFirst({
    where: { automationId: automation.id, commenterId: userId },
    select: { commenterName: true },
  });
  const commenterName = openingLog?.commenterName ?? null;

  let accessToken: string;
  try {
    accessToken = decryptToken(automation.instagramAccount.accessToken);
  } catch {
    return;
  }

  // Follow-gate: before revealing the link, verify the user follows. On a
  // `followcheck:` tap a non-follower gets the prompt again (no quota spent);
  // on a read fallback a non-follower is silently skipped — the gate must not
  // be bypassable by just reading the DM and waiting. Following, or
  // unverifiable (null), falls through and delivers the link — fail-open so a
  // real follower is never trapped.
  if ((isFollowCheck || fallback) && automation.requireFollow) {
    const follows = await followStatus(automation, accessToken, userId);
    if (follows === false) {
      if (fallback) return;
      const promptText = renderMessageWithoutLink({
        message:
          automation.followPromptMessage ||
          "one quick thing before i send it: follow the account, then tap the button and the link is yours",
        commenterName,
      });
      try {
        await sendDirectMessageWithButton(
          accessToken,
          automation.instagramAccount.instagramId,
          userId,
          promptText,
          automation.followPromptButtonLabel || "i'm following",
          `followcheck:${automation.id}`
        );
      } catch (error) {
        console.log(
          "[DM Worker] Failed to re-send follow prompt:",
          formatError(error)
        );
      }
      return;
    }
  }

  const usage = await reserveWorkspaceDMSend(automation.workspaceId);
  if (!usage.allowed) {
    await prisma.dmLog.upsert({
      where: {
        automationId_commentId: { automationId: automation.id, commentId: dedupeId },
      },
      create: {
        workspaceId: automation.workspaceId,
        automationId: automation.id,
        instagramAccountId: automation.instagramAccountId,
        commenterId: userId,
        commenterName,
        commentText: "(button tap)",
        commentId: dedupeId,
        status: "SKIPPED_PLAN_LIMIT",
        errorMessage: `Monthly DM limit reached (${usage.limit})`,
      },
      update: { status: "SKIPPED_PLAN_LIMIT" },
    });
    return;
  }

  try {
    // The opening DM was a private reply, which carries text only; its files
    // go now that the tap has opened the conversation.
    await sendFiles(accessToken, instagramAccountId, userId, automation.openingDmAttachments, "opening DM");
    const { automation: version, variant } = pickVariant(await withCampaignEntitlements(await withFreeWindow(automation)));
    const picked = await prepareForContact(version, userId);
    if (picked) await deliverOrAskForLead(accessToken, picked, userId, commenterName, "postback");
    await afterSent(automation, userId);
    await prisma.dmLog.upsert({
      where: {
        automationId_commentId: { automationId: automation.id, commentId: dedupeId },
      },
      create: {
        workspaceId: automation.workspaceId,
        automationId: automation.id,
        instagramAccountId: automation.instagramAccountId,
        commenterId: userId,
        commenterName,
        commentText: "(button tap)",
        commentId: dedupeId,
        status: "SENT",
        dmSentAt: new Date(),
        variant,
      },
      update: { status: "SENT", dmSentAt: new Date(), errorMessage: null, variant },
    });
  } catch (error) {
    await releaseWorkspaceDMReservation(automation.workspaceId, usage.periodStart);

    // The read fallback is speculative: it only runs when the user read the
    // opening DM and never tapped the button, which means they never messaged
    // us, which means the 24-hour window is closed and Meta rejects the send
    // ("outside of allowed window"). That is the expected outcome here, not a
    // failure the user can act on — so don't log it as FAILED and don't retry
    // it against a window that cannot reopen on its own. It still delivers in
    // the case that does work: the user replied by typing instead of tapping.
    if (fallback) {
      console.log(
        "[DM Worker] Read fallback not delivered (messaging window closed):",
        formatError(error)
      );
      return;
    }

    await prisma.dmLog.upsert({
      where: {
        automationId_commentId: { automationId: automation.id, commentId: dedupeId },
      },
      create: {
        workspaceId: automation.workspaceId,
        automationId: automation.id,
        instagramAccountId: automation.instagramAccountId,
        commenterId: userId,
        commenterName,
        commentText: "(button tap)",
        commentId: dedupeId,
        status: "FAILED",
        errorMessage: formatError(error),
      },
      update: { status: "FAILED", errorMessage: formatError(error) },
    });
    throw error;
  }
}

/**
 * A comment campaign sent its link in the private reply, with a button for
 * its files: the tap opened the conversation, so the files can go now, then
 * the quick replies and follow-ups that need an open conversation.
 */
async function answerFilesTap(
  instagramAccountId: string,
  userId: string,
  automationId: string
): Promise<void> {
  const automation = await prisma.automation.findFirst({
    where: { id: automationId, isActive: true },
    include: FLOW_INCLUDE,
  });
  if (
    !automation ||
    automation.instagramAccount.instagramId !== instagramAccountId ||
    !automation.instagramAccount.accessToken
  ) {
    return;
  }
  let accessToken: string;
  try {
    accessToken = decryptToken(automation.instagramAccount.accessToken);
  } catch {
    return;
  }
  const openingLog = await prisma.dmLog.findFirst({
    where: { automationId: automation.id, commenterId: userId },
    select: { commenterName: true },
  });
  const commenterName = openingLog?.commenterName ?? null;
  const sent =
    (await sendFiles(accessToken, instagramAccountId, userId, automation.dmAttachments, "files button")) +
    ((await sendCardsIfAny(accessToken, instagramAccountId, userId, automation.dmCards, "files button")) ? 1 : 0);
  await prisma.dmLog.upsert({
    where: { automationId_commentId: { automationId: automation.id, commentId: `files:${userId}` } },
    create: {
      workspaceId: automation.workspaceId,
      automationId: automation.id,
      instagramAccountId: automation.instagramAccountId,
      commenterId: userId,
      commenterName,
      commentText: "(files button tap)",
      commentId: `files:${userId}`,
      status: sent > 0 ? "SENT" : "FAILED",
      dmSentAt: sent > 0 ? new Date() : null,
      errorMessage: sent > 0 ? null : "No file could be sent",
    },
    update: {
      status: sent > 0 ? "SENT" : "FAILED",
      dmSentAt: sent > 0 ? new Date() : undefined,
      errorMessage: sent > 0 ? null : "No file could be sent",
    },
  });
  await afterReveal(accessToken, automation, userId, commenterName);
}

/**
 * Send one scheduled follow-up, then schedule the next step. Stops when the
 * person has written since the previous message (if the campaign says so) and
 * never sends outside Instagram's 24-hour window.
 */
async function processFollowUp(job: Job<ProcessFollowUpJob>): Promise<void> {
  const { instagramAccountId, userId, automationId, commenterName } = job.data;
  const step = job.data.step ?? 0;

  if (await isAutomationPaused(instagramAccountId, userId)) return;

  const automation = await prisma.automation.findFirst({
    where: { id: automationId, isActive: true },
    include: { instagramAccount: true },
  });

  if (
    !automation ||
    !automation.followUpEnabled ||
    !automation.followUpMessage?.trim() ||
    automation.instagramAccount.instagramId !== instagramAccountId ||
    !automation.instagramAccount.accessToken
  ) {
    return;
  }

  const steps = (automation.followUpSteps as FollowUpStep[] | null) ?? [];
  const message = step === 0 ? automation.followUpMessage : steps[step - 1]?.message;
  const files = step === 0 ? automation.followUpAttachments : steps[step - 1]?.attachments;
  if (!message?.trim()) return;

  const lastInbound = await getLastInbound(instagramAccountId, userId);
  if (
    automation.followUpStopOnReply &&
    job.data.sentAfter &&
    lastInbound &&
    lastInbound > new Date(job.data.sentAfter)
  ) {
    return; // They wrote back: the sequence is over.
  }
  // Jobs from before contacts were recorded have no lastInbound; the old
  // single follow-up still goes, and Meta enforces the window itself.
  if (lastInbound && !windowFromLastInbound(lastInbound).open) {
    console.log("[DM Worker] Follow-up skipped: the 24-hour window has closed");
    return;
  }

  let accessToken: string;
  try {
    accessToken = decryptToken(automation.instagramAccount.accessToken);
  } catch {
    return;
  }

  try {
    await sendDirectMessage(
      accessToken,
      automation.instagramAccount.instagramId,
      userId,
      renderMessageWithoutLink({
        message,
        commenterName: commenterName ?? null,
      })
    );
  } catch (error) {
    console.log(
      "[DM Worker] Failed to send follow-up message:",
      formatError(error)
    );
    return;
  }
  await sendFiles(accessToken, automation.instagramAccount.instagramId, userId, files, "follow-up");

  const next = steps[step];
  if (next) {
    await getDMQueue().add(
      FOLLOWUP_JOB_NAME,
      { ...job.data, step: step + 1, sentAfter: new Date().toISOString() },
      {
        delay: Math.max(0, next.delayMinutes) * 60_000,
        jobId: `followup_${automation.id}_${userId}_${step + 1}`,
      }
    );
  }
}

/**
 * Reply to an inbound DM whose text matches a campaign's keywords.
 *
 * The user has messaged us, so the conversation is already open: this path
 * skips the opening DM (which exists to work around private-reply limits from
 * comments) and delivers the reveal directly, honouring the follow gate.
 * Dedup is per inbound message id, so each message triggers at most one reply.
 */
async function processMessage(job: Job<ProcessMessageJob>): Promise<void> {
  const { instagramAccountId, messageId, messageText, senderId } = job.data;
  const kind = job.data.kind ?? "dm";

  const heardOn = await prisma.instagramAccount.findUnique({
    where: { instagramId: instagramAccountId },
    select: { id: true, workspaceId: true },
  });
  if (heardOn) {
    await recordEvent({
      workspaceId: heardOn.workspaceId,
      type: "message.received",
      key: `msg:${messageId}`,
      occurredAt: new Date(job.timestamp ?? Date.now()),
      actor: "person",
      origin: "meta.webhook",
      instagramAccountId: heardOn.id,
      igsid: senderId,
      mediaKind: kind === "story_reply" || kind === "story_mention" ? "story" : null,
      // An ig.me link's ref names who sent them: a collab partner, a placement.
      partner: kind === "referral" || kind === "ad" ? (job.data.ref ?? null) : null,
      data: { kind, message_id: messageId, ...(messageText ? { text: messageText.slice(0, 2000) } : {}), ...(job.data.adId ? { ad_id: job.data.adId } : {}), ...(job.data.quickReplyPayload ? { quick_reply: true } : {}) },
    });
  }

  const { firstContact } = await recordInbound(instagramAccountId, senderId);
  if (await isAutomationPaused(instagramAccountId, senderId)) return;

  // A tap on one of our quick-reply buttons: answer it, don't keyword-match
  // the button's title.
  if (job.data.quickReplyPayload?.startsWith("qr:")) {
    await handleQuickReply(instagramAccountId, senderId, job.data.quickReplyPayload);
    return;
  }

  // We asked them for an email or phone in the last 24 hours: this is it.
  if (kind === "dm") {
    const awaiting = await getAwaitingLead(instagramAccountId, senderId);
    if (awaiting && windowFromLastInbound(awaiting.since).open) {
      await handleLeadAnswer(instagramAccountId, senderId, messageText, awaiting);
      return;
    }
  }

  // Each kind of message has its own switch on the campaign.
  // A ref link names its campaign; an ad matches campaigns listing that ad,
  // or any ad when the list is empty.
  const trigger =
    kind === "story_mention"
      ? { storyMentionTriggerEnabled: true }
      : kind === "story_reply"
        ? { storyReplyTriggerEnabled: true }
        : kind === "referral"
          ? { refKey: job.data.ref ?? "" }
          : kind === "ad"
            ? {
                OR: [
                  ...(job.data.ref ? [{ refKey: job.data.ref }] : []),
                  { adTriggerEnabled: true, adIds: { isEmpty: true } },
                  ...(job.data.adId ? [{ adTriggerEnabled: true, adIds: { has: job.data.adId } }] : []),
                ],
              }
            : { dmTriggerEnabled: true };

  const automations = await prisma.automation.findMany({
    where: {
      ...trigger,
      isActive: true,
      instagramAccount: { instagramId: instagramAccountId },
    },
    include: {
      instagramAccount: true,
      workspace: true,
      trackedLinks: {
        select: { slug: true, label: true, destinationUrl: true },
        orderBy: { createdAt: "asc" },
      },
    },
    orderBy: { createdAt: "asc" },
  });

  if (kind === "ad" && automations.length === 0 && messageText) {
    await processMessage({ ...job, data: { ...job.data, kind: "dm" } } as Job<ProcessMessageJob>);
    return;
  }

  const dedupeId = `dm:${messageId}`;
  let answered = false;

  for (const campaign of automations) {
    const { automation: picked, variant } = pickVariant(await withCampaignEntitlements(await withFreeWindow(campaign)));
    // A story mention, a ref link or an ad has no words to match: it is the trigger.
    const matchResult =
      picked.matchAnyWord || kind === "story_mention" || kind === "referral" || kind === "ad"
        ? { matched: true, matchedKeyword: null }
        : matchKeywords(
            messageText,
            picked.keywords,
            picked.wholeWordMatch
          );

    if (!matchResult.matched) continue;
    answered = true;

    const automation = await prepareForContact(picked, senderId);
    if (!automation) continue;

    const existingLog = await prisma.dmLog.findUnique({
      where: {
        automationId_commentId: {
          automationId: automation.id,
          commentId: dedupeId,
        },
      },
    });

    // Already replied to this message (or deliberately skipped it) — a retry
    // of the job must not send a second DM.
    if (
      existingLog?.status === "SENT" ||
      existingLog?.status === "SKIPPED_PLAN_LIMIT"
    ) {
      continue;
    }

    const logBase = {
      workspaceId: automation.workspaceId,
      automationId: automation.id,
      instagramAccountId: automation.instagramAccountId,
      commenterId: senderId,
      commentText:
        kind === "referral"
          ? `(opened ig.me link, ref ${job.data.ref})`
          : kind === "ad"
            ? `(from ad ${job.data.adId ?? ""}) ${messageText}`.trim()
            : kind === "story_mention"
          ? "(mentioned you in their story)"
          : kind === "story_reply"
            ? `(story reply) ${messageText}`
            : messageText,
      commentId: dedupeId,
      matchedKeyword: matchResult.matchedKeyword,
    };

    if (!automation.instagramAccount.accessToken) {
      await prisma.dmLog.upsert({
        where: {
          automationId_commentId: {
            automationId: automation.id,
            commentId: dedupeId,
          },
        },
        create: {
          ...logBase,
          status: "FAILED",
          errorMessage: "No Instagram access token available",
        },
        update: {
          status: "FAILED",
          errorMessage: "No Instagram access token available",
        },
      });
      continue;
    }

    let accessToken: string;
    try {
      accessToken = decryptToken(automation.instagramAccount.accessToken);
    } catch {
      await prisma.dmLog.upsert({
        where: {
          automationId_commentId: {
            automationId: automation.id,
            commentId: dedupeId,
          },
        },
        create: {
          ...logBase,
          status: "FAILED",
          errorMessage: "Failed to decrypt Instagram access token",
        },
        update: {
          status: "FAILED",
          errorMessage: "Failed to decrypt Instagram access token",
        },
      });
      continue;
    }

    // Reuse a name captured on an earlier interaction so {username} still
    // renders — the messages webhook carries only the sender's IGSID.
    const priorLog = await prisma.dmLog.findFirst({
      where: { automationId: automation.id, commenterId: senderId },
      select: { commenterName: true },
    });
    const commenterName = priorLog?.commenterName ?? null;

    // Follow gate: anyone not confirmed as a follower gets the prompt instead of
    // the link, with the same `followcheck:` button that re-verifies on tap.
    // `null` (unverifiable) prompts too — this is first contact, exactly like a
    // comment, so it follows processComment's fail-closed rule rather than the
    // postback path's fail-open one. Fail-open is only safe after a tap, where
    // the user has already claimed to follow; here it would hand the link to
    // anyone whose status the API happens not to resolve.
    let sendFollowPrompt = false;
    if (automation.requireFollow) {
      const follows = await followStatus(automation, accessToken, senderId);
      sendFollowPrompt = follows !== true;
    }

    const usage = await reserveWorkspaceDMSend(automation.workspaceId);
    if (!usage.allowed) {
      await prisma.dmLog.upsert({
        where: {
          automationId_commentId: {
            automationId: automation.id,
            commentId: dedupeId,
          },
        },
        create: {
          ...logBase,
          status: "SKIPPED_PLAN_LIMIT",
          errorMessage: `Monthly DM limit reached (${usage.limit})`,
        },
        update: {
          status: "SKIPPED_PLAN_LIMIT",
          errorMessage: `Monthly DM limit reached (${usage.limit})`,
        },
      });
      continue;
    }

    try {
      if (sendFollowPrompt) {
        const promptText = renderMessageWithoutLink({
          message:
            automation.followPromptMessage ||
            "Almost there! Follow me and tap the button below to grab your link 💛",
          commenterName,
        });
        await sendDirectMessageWithButton(
          accessToken,
          automation.instagramAccount.instagramId,
          senderId,
          promptText,
          automation.followPromptButtonLabel || "I'm following ✅",
          `followcheck:${automation.id}`
        );
      } else {
        // Link (or the lead question), then quick replies and follow-ups.
        // Not behind the follow prompt: no link went out in that branch.
        await deliverOrAskForLead(
          accessToken,
          automation,
          senderId,
          commenterName,
          "message trigger"
        );
      }

      await prisma.dmLog.upsert({
        where: {
          automationId_commentId: {
            automationId: automation.id,
            commentId: dedupeId,
          },
        },
        create: {
          ...logBase,
          commenterName,
          status: "SENT",
          dmSentAt: new Date(),
          variant,
        },
        update: {
          status: "SENT",
          dmSentAt: new Date(),
          errorMessage: null,
          variant,
        },
      });
      await afterSent(automation, senderId);
    } catch (error) {
      await releaseWorkspaceDMReservation(
        automation.workspaceId,
        usage.periodStart
      );
      await prisma.dmLog.upsert({
        where: {
          automationId_commentId: {
            automationId: automation.id,
            commentId: dedupeId,
          },
        },
        create: {
          ...logBase,
          commenterName,
          status: "FAILED",
          attempts: job.attemptsMade + 1,
          errorMessage: formatError(error),
        },
        update: {
          status: "FAILED",
          attempts: job.attemptsMade + 1,
          errorMessage: formatError(error),
        },
      });
      throw error;
    }
  }

  if (!answered && (kind === "dm" || kind === "story_reply") && !job.data.quickReplyPayload) {
    if (await sendSmartDmAnswer(instagramAccountId, senderId, messageText, messageId)) return;
    if (kind !== "dm") return;
    if (firstContact) await sendWelcome(instagramAccountId, senderId);
    else await sendDefaultReply(instagramAccountId, senderId);
  }
}

async function processJob(job: Job<DmQueueJob>): Promise<void> {
  if (job.name === POSTBACK_JOB_NAME) {
    return processPostback(job as Job<ProcessPostbackJob>);
  }
  if (job.name === FOLLOWUP_JOB_NAME) {
    return processFollowUp(job as Job<ProcessFollowUpJob>);
  }
  if (job.name === MESSAGE_JOB_NAME) {
    return processMessage(job as Job<ProcessMessageJob>);
  }
  return processComment(job as Job<ProcessCommentJob>);
}

async function recordWorkerFailure(
  job: Job<DmQueueJob> | undefined,
  error: Error
) {
  try {
    const instagramAccountId = job?.data.instagramAccountId;
    const commentId =
      job && "commentId" in job.data ? job.data.commentId : null;
    const account = instagramAccountId
      ? await prisma.instagramAccount.findUnique({
          where: { instagramId: instagramAccountId },
          select: { workspaceId: true },
        })
      : null;

    await prisma.operationalEvent.create({
      data: {
        workspaceId: account?.workspaceId ?? null,
        source: "WORKER",
        level: "ERROR",
        message: `DM worker job ${job?.id ?? "unknown"} failed: ${error.message}`,
        payload: {
          jobId: job?.id ?? null,
          attemptsMade: job?.attemptsMade ?? null,
          instagramAccountId: instagramAccountId ?? null,
          commentId,
        },
      },
    });

    await recordWorkerAlert({
      level: "error",
      message: error.message,
      jobId: job?.id,
      instagramAccountId,
      commentId: commentId ?? undefined,
    });
  } catch (recordError) {
    console.error(
      "[DM Worker] Failed to record worker failure:",
      formatError(recordError)
    );
  }
}

export function createDMWorker(): Worker<DmQueueJob> {
  const worker = new Worker<DmQueueJob>(
    "dm-processing",
    processJob,
    {
      connection: getRedisConnection(),
      concurrency: 5,
      settings: {
        backoffStrategy: (attemptsMade: number) =>
          BACKOFF_DELAYS[Math.min(attemptsMade - 1, BACKOFF_DELAYS.length - 1)],
      },
    }
  );

  worker.on("completed", (job) => {
    console.log(`[DM Worker] Job ${job.id} completed`);
  });

  worker.on("failed", (job, err) => {
    console.error(
      `[DM Worker] Job ${job?.id} failed (attempt ${job?.attemptsMade}):`,
      err.message
    );
    void recordWorkerFailure(job, err);
  });

  worker.on("error", (err) => {
    console.error("[DM Worker] Worker error:", err.message);
    void prisma.operationalEvent
      .create({
        data: {
          source: "WORKER",
          level: "ERROR",
          message: `DM worker process error: ${err.message}`,
          payload: { name: err.name },
        },
      })
      .catch((recordError) => {
        console.error(
          "[DM Worker] Failed to record worker process error:",
          formatError(recordError)
        );
      });
  });

  return worker;
}

