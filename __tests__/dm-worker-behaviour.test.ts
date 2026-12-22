import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

/*
 * Pins the DM worker's behaviour branch by branch: every skip, retry, log row,
 * event and message, so the worker can be restructured without a send changing.
 * Collaborators the worker only orchestrates (the event spine, slips, steps,
 * entitlements, the person record) are mocked so each call can be asserted.
 */

const m = vi.hoisted(() => {
  const fn = () => vi.fn();
  return {
    prisma: {
      automation: { findMany: fn(), findFirst: fn() },
      lead: { upsert: fn(), update: fn() },
      dmLog: { findUnique: fn(), findFirst: fn(), upsert: fn(), update: fn(), create: fn(), count: fn(), findMany: fn() },
      instagramAccount: { findUnique: fn() },
      contact: { findUnique: fn(), update: fn() },
      operationalEvent: { create: fn(), findFirst: fn() },
      smartReply: { findMany: fn(), count: fn(), upsert: fn(), update: fn(), updateMany: fn() },
      journeyEvent: { findUnique: fn() },
    },
    meta: {
      getUserFollowStatus: fn(),
      sendCommentReply: fn(),
      getMediaInfo: fn(),
      getCommentThread: fn(),
      sendDirectMessage: fn(),
      sendDirectMessageWithButton: fn(),
      sendDirectMessageWithLinkButton: fn(),
      sendPrivateReply: fn(),
      sendPrivateReplyWithButton: fn(),
      sendPrivateReplyWithLinkButton: fn(),
      sendQuickReplies: fn(),
      sendAttachment: fn(),
      sendCards: fn(),
      sendTypingOn: fn(),
    },
    decryptToken: fn(),
    reserveDMSlot: fn(),
    reserveWorkspaceDMSend: fn(),
    releaseWorkspaceDMReservation: fn(),
    contacts: {
      getAwaitingLead: fn(),
      getLastInbound: fn(),
      isAutomationPaused: fn(),
      recordInbound: fn(),
      setAwaitingLead: fn(),
      tagContact: fn(),
    },
    queueAdd: fn(),
    recordEvent: fn(),
    settleSpine: fn(),
    issueSlip: fn(),
    prepareForContact: fn(),
    workspaceHas: fn(),
    withCampaignEntitlements: fn(),
    decideSmartReply: fn(),
    notifyWorkspace: fn(),
    decideDm: fn(),
    writePublicReply: fn(),
    loadRecord: fn(),
    assemble: fn(),
    publicBrief: fn(),
    settleMemory: fn(),
    writeMemory: fn(),
    openEscalation: fn(),
    emitEvent: fn(),
    pushLead: fn(),
    sendLeadEmail: fn(),
    recordWorkerAlert: fn(),
    worker: { name: "", processor: null as unknown, options: null as unknown, handlers: {} as Record<string, (...a: unknown[]) => unknown> },
  };
});

vi.mock("@/lib/db/client", () => ({ prisma: m.prisma }));
vi.mock("@/lib/meta/client", () => {
  class MetaApiError extends Error {
    code: number;
    constructor(code: number, _sub: number | undefined, _trace: string | undefined, message: string) {
      super(message);
      this.code = code;
    }
  }
  class TokenExpiredError extends Error {}
  class RateLimitError extends Error {}
  return { ...m.meta, MetaApiError, TokenExpiredError, RateLimitError };
});
vi.mock("@/lib/meta/oauth", () => ({ decryptToken: m.decryptToken }));
vi.mock("@/lib/utils/rate-limiter", () => ({ reserveDMSlot: m.reserveDMSlot }));
vi.mock("@/lib/billing/usage", () => ({
  reserveWorkspaceDMSend: m.reserveWorkspaceDMSend,
  releaseWorkspaceDMReservation: m.releaseWorkspaceDMReservation,
}));
vi.mock("@/lib/contacts", () => m.contacts);
vi.mock("@/lib/queue/client", () => ({
  getDMQueue: () => ({ add: m.queueAdd }),
  getRedisConnection: () => "redis",
  POSTBACK_JOB_NAME: "process-postback",
  FOLLOWUP_JOB_NAME: "process-followup",
  MESSAGE_JOB_NAME: "process-message",
  TOUCH_JOB_NAME: "record-touch",
}));
vi.mock("bullmq", () => ({
  Worker: function Worker(name: string, processor: unknown, options: unknown) {
    Object.assign(m.worker, { name, processor, options, handlers: {} });
    return {
      on: (event: string, handler: (...a: unknown[]) => unknown) => {
        m.worker.handlers[event] = handler;
      },
      close: vi.fn(),
    };
  },
}));
vi.mock("@/lib/spine/record", () => ({ recordEvent: m.recordEvent, settleSpine: m.settleSpine }));
vi.mock("@/lib/spine/slip", () => ({ issueSlip: m.issueSlip }));
vi.mock("@/lib/flow-steps", () => ({ prepareForContact: m.prepareForContact }));
vi.mock("@/lib/entitlements", () => ({ workspaceHas: m.workspaceHas, withCampaignEntitlements: m.withCampaignEntitlements }));
vi.mock("@/lib/smart/decide", async (orig) => ({ ...(await orig<typeof import("../lib/smart/decide")>()), decideSmartReply: m.decideSmartReply }));
vi.mock("@/lib/notify", () => ({ notifyWorkspace: m.notifyWorkspace }));
vi.mock("@/lib/smart/store", () => ({ redisSmartStore: { store: true } }));
vi.mock("@/lib/smart/dm-answer", async (orig) => ({ ...(await orig<typeof import("../lib/smart/dm-answer")>()), decideDm: m.decideDm }));
vi.mock("@/lib/knowledge/sources", () => ({ loadKnowledge: vi.fn(async () => ({ chunks: [{ title: "Setup", body: "The guide runs on any phone browser.", url: null }] })) }));
vi.mock("@/lib/smart/public-reply", async (orig) => ({
  ...(await orig<typeof import("../lib/smart/public-reply")>()),
  writePublicReply: m.writePublicReply,
}));
vi.mock("@/lib/knowledge/brain", () => ({ accountBrain: vi.fn(async () => ({ knowledge: "k" })) }));
vi.mock("@/lib/person/context", () => ({ loadRecord: m.loadRecord, assemble: m.assemble, publicBrief: m.publicBrief, saidTo: () => ["Hi before"] }));
vi.mock("@/lib/person/door", () => ({ writeMemory: m.writeMemory, settleMemory: m.settleMemory }));
vi.mock("@/lib/person/escalate", () => ({ openEscalation: m.openEscalation }));
vi.mock("@/lib/outgoing-webhook", () => ({ emitEvent: m.emitEvent }));
vi.mock("@/lib/integrations", () => ({ pushLead: m.pushLead }));
vi.mock("@/lib/email/lead-resource", () => ({ sendLeadEmail: m.sendLeadEmail }));
vi.mock("@/lib/ops/worker-health", () => ({ recordWorkerAlert: m.recordWorkerAlert }));

import { createDMWorker, FILES_PAYLOAD_PREFIX, isEngagement, isExcludedPost, mediaKindOf } from "../lib/queue/dm-worker";
import { MetaApiError, RateLimitError, TokenExpiredError } from "@/lib/meta/client";

const PERIOD = new Date("2026-12-01T00:00:00Z");
const account = {
  id: "row_1",
  instagramId: "ig_1",
  accessToken: "enc",
  username: "brand",
  name: "Brand",
  brandVoice: null,
  smartProvider: "gemini",
  smartDailyLimit: 50,
  leadEmailFromName: null,
  leadEmailLogoUrl: null,
  leadEmailColor: null,
  outgoingWebhookUrl: "https://hooks.test/x",
};

function campaign(over: Record<string, unknown> = {}) {
  return {
    id: "c1",
    name: "Guide",
    workspaceId: "ws_1",
    instagramAccountId: "row_1",
    keywords: ["GUIDE"],
    wholeWordMatch: true,
    matchAnyWord: false,
    matchAnyPost: true,
    smartRepliesEnabled: false,
    smartPublicReplyEnabled: false,
    smartResourceDescription: null,
    smartApprovalFirstN: 0,
    dmMessage: "Hi {username}: https://x.test/g",
    dmMessageVariants: [],
    publicReplyEnabled: false,
    publicReplyMessage: null,
    publicReplyMessages: [] as string[],
    openingDmEnabled: false,
    openingDmMessage: null,
    openingDmButtonLabel: null,
    openingDmAttachments: null,
    requireFollow: false,
    followPromptMessage: null,
    followPromptButtonLabel: null,
    leadCaptureEnabled: false,
    leadCaptureType: "email",
    leadCapturePrompt: null,
    linkButtonLabel: null,
    trackedLinks: [] as { slug: string; label: string | null; destinationUrl: string }[],
    dmAttachments: null,
    dmCards: null,
    attachmentButtonLabel: null,
    followUpEnabled: false,
    followUpMessage: null,
    followUpDelayMinutes: 0,
    followUpSteps: [],
    followUpAttachments: null,
    followUpStopOnReply: true,
    quickReplyQuestion: null,
    quickReplies: [],
    addTags: [],
    removeTags: [],
    freeClaimsCap: null,
    freeUntil: null,
    instagramAccount: account,
    workspace: { id: "ws_1" },
    ...over,
  };
}

let mediaSeq = 0;
function commentJob(data: Record<string, unknown> = {}, extra: Record<string, unknown> = {}) {
  mediaSeq += 1;
  return {
    name: "process-comment",
    id: "job_c",
    attemptsMade: 1,
    timestamp: Date.parse("2026-12-10T10:00:00Z"),
    data: {
      instagramAccountId: "ig_1",
      commentId: "cm_1",
      commentText: "send the GUIDE please",
      commenterId: "u1",
      commenterName: "sam",
      mediaId: `media_${mediaSeq}`,
      ...data,
    },
    ...extra,
  };
}
const postbackJob = (data: Record<string, unknown> = {}) => ({
  name: "process-postback",
  id: "job_p",
  attemptsMade: 0,
  data: { instagramAccountId: "ig_1", userId: "u1", payload: "reveal:c1", ...data },
});
const followUpJob = (data: Record<string, unknown> = {}) => ({
  name: "process-followup",
  id: "job_f",
  attemptsMade: 0,
  data: { instagramAccountId: "ig_1", userId: "u1", automationId: "c1", commenterName: "sam", step: 0, sentAfter: new Date(Date.now() - 3600_000).toISOString(), ...data },
});
const messageJob = (data: Record<string, unknown> = {}) => ({
  name: "process-message",
  id: "job_m",
  attemptsMade: 2,
  timestamp: Date.parse("2026-12-10T10:00:00Z"),
  data: { instagramAccountId: "ig_1", messageId: "mid_1", messageText: "GUIDE please", senderId: "u1", ...data },
});

type Processor = (job: unknown) => Promise<void>;
function run(job: unknown): Promise<void> {
  createDMWorker();
  return (m.worker.processor as Processor)(job);
}

const smartDecision = {
  category: "keyword_in_sentence",
  ignore: false,
  sendResource: true,
  publicReply: "On its way!",
  dmOpener: "Here you go.",
  source: "model",
  provider: "gemini",
  matchedKeyword: "GUIDE",
};

let log: ReturnType<typeof vi.spyOn>;
let error: ReturnType<typeof vi.spyOn>;

beforeEach(() => {
  vi.clearAllMocks();
  log = vi.spyOn(console, "log").mockImplementation(() => {});
  error = vi.spyOn(console, "error").mockImplementation(() => {});
  for (const model of Object.values(m.prisma)) for (const f of Object.values(model)) f.mockReset();
  m.prisma.automation.findMany.mockResolvedValue([campaign()]);
  m.prisma.automation.findFirst.mockResolvedValue(campaign());
  m.prisma.dmLog.findUnique.mockResolvedValue(null);
  m.prisma.dmLog.findFirst.mockImplementation(async (a: { where: { status?: string } }) => (a.where.status === "SENT" ? null : { commenterName: "sam" }));
  m.prisma.dmLog.upsert.mockResolvedValue({});
  m.prisma.dmLog.update.mockResolvedValue({});
  m.prisma.dmLog.create.mockResolvedValue({});
  m.prisma.dmLog.count.mockResolvedValue(0);
  m.prisma.dmLog.findMany.mockResolvedValue([]);
  m.prisma.instagramAccount.findUnique.mockResolvedValue({ id: "row_1", workspaceId: "ws_1", accessToken: null, excludedPostCodes: [] });
  m.prisma.contact.findUnique.mockResolvedValue(null);
  m.prisma.contact.update.mockResolvedValue({});
  m.prisma.operationalEvent.create.mockResolvedValue({});
  m.prisma.smartReply.findMany.mockResolvedValue([]);
  m.prisma.smartReply.count.mockResolvedValue(0);
  m.prisma.smartReply.upsert.mockResolvedValue({});
  m.prisma.smartReply.update.mockResolvedValue({});
  m.prisma.operationalEvent.findFirst.mockResolvedValue(null);
  m.prisma.smartReply.updateMany.mockResolvedValue({ count: 0 });
  m.prisma.lead.upsert.mockResolvedValue({ id: "lead_1" });
  m.prisma.lead.update.mockResolvedValue({});
  m.prisma.journeyEvent.findUnique.mockResolvedValue({ id: "ev_1" });
  for (const f of Object.values(m.meta)) f.mockResolvedValue({});
  m.meta.getUserFollowStatus.mockResolvedValue(true);
  m.meta.getMediaInfo.mockResolvedValue({ caption: "a post", permalink: "https://www.instagram.com/p/ABC/", timestamp: "2026-12-01T00:00:00Z" });
  m.decryptToken.mockImplementation((t: string) => (t === "bad" ? (() => { throw new Error("bad key"); })() : `plain_${t}`));
  m.reserveWorkspaceDMSend.mockResolvedValue({ allowed: true, limit: 2000, periodStart: PERIOD });
  m.releaseWorkspaceDMReservation.mockResolvedValue({});
  m.reserveDMSlot.mockResolvedValue({ allowed: true, shouldSkip: false, shouldRequeue: false, requeueDelayMs: 0 });
  m.contacts.isAutomationPaused.mockResolvedValue(false);
  m.contacts.recordInbound.mockResolvedValue({ firstContact: false });
  m.contacts.getLastInbound.mockResolvedValue(new Date(Date.now() - 2 * 3600_000));
  m.contacts.getAwaitingLead.mockResolvedValue(null);
  m.contacts.setAwaitingLead.mockResolvedValue(undefined);
  m.contacts.tagContact.mockResolvedValue(undefined);
  m.queueAdd.mockResolvedValue({});
  m.recordEvent.mockResolvedValue({ id: "e", created: true });
  m.settleSpine.mockResolvedValue(undefined);
  m.issueSlip.mockImplementation(async (a: unknown) => a);
  m.prepareForContact.mockImplementation(async (a: unknown) => a);
  m.workspaceHas.mockResolvedValue(true);
  m.withCampaignEntitlements.mockImplementation(async (a: unknown) => a);
  m.decideSmartReply.mockResolvedValue(smartDecision);
  m.decideDm.mockResolvedValue(null);
  m.writePublicReply.mockResolvedValue(null);
  m.loadRecord.mockResolvedValue({ personId: "p1", username: "sam", events: [] });
  m.assemble.mockReturnValue({ used: { events: ["e1"], memory: [] }, dropped: 0, recalled: ["mem_1", "mem_2"] });
  m.publicBrief.mockReturnValue({ text: "brief", said: ["Told you"], evidence: { events: ["e1"], memory: ["mem_1"] }, recalled: ["mem_1"] });
  m.writeMemory.mockResolvedValue({ id: "mem_new", hold: "none" });
  m.openEscalation.mockResolvedValue(undefined);
  m.emitEvent.mockResolvedValue(undefined);
  m.pushLead.mockResolvedValue(undefined);
  m.sendLeadEmail.mockResolvedValue(undefined);
});

afterEach(() => {
  log.mockRestore();
  error.mockRestore();
});

const dmLogUpdates = () => m.prisma.dmLog.update.mock.calls.map((c: unknown[]) => (c[0] as { data: Record<string, unknown> }).data);

// ─── Pure helpers ────────────────────────────────────────────────────────────

describe("helpers", () => {
  it("names a post's kind from its permalink, and a Live as live", () => {
    expect(mediaKindOf("https://instagram.com/reel/x/")).toBe("reel");
    expect(mediaKindOf("https://instagram.com/reels/x/")).toBe("reel");
    expect(mediaKindOf("https://instagram.com/p/x/")).toBe("post");
    expect(mediaKindOf("https://instagram.com/tv/x/")).toBe("video");
    expect(mediaKindOf("")).toBeNull();
    expect(mediaKindOf("", true)).toBe("live");
  });

  it("excludes a post by its shortcode and ignores blank codes", () => {
    expect(isExcludedPost("https://instagram.com/p/ABC/", ["ABC"])).toBe(true);
    expect(isExcludedPost("https://instagram.com/p/ABC/", ["", "XYZ"])).toBe(false);
    expect(isExcludedPost("", [""])).toBe(false);
  });

  it("an engagement campaign has no keywords, smart replies on and is not any-word", () => {
    expect(isEngagement({ keywords: [], smartRepliesEnabled: true, matchAnyWord: false })).toBe(true);
    expect(isEngagement({ keywords: ["x"], smartRepliesEnabled: true, matchAnyWord: false })).toBe(false);
    expect(isEngagement({ keywords: [], smartRepliesEnabled: true, matchAnyWord: true })).toBe(false);
    expect(isEngagement({ keywords: [], smartRepliesEnabled: false, matchAnyWord: false })).toBe(false);
  });

  it("the files button payload prefix", () => {
    expect(FILES_PAYLOAD_PREFIX).toBe("files:");
  });
});

// ─── The worker process ──────────────────────────────────────────────────────

describe("worker", () => {
  it("listens on dm-processing, five at a time, backing off 5, 15 then 45 minutes", () => {
    createDMWorker();
    expect(m.worker.name).toBe("dm-processing");
    const options = m.worker.options as { connection: unknown; concurrency: number; settings: { backoffStrategy: (n: number) => number } };
    expect(options.connection).toBe("redis");
    expect(options.concurrency).toBe(5);
    expect([1, 2, 3, 4, 9].map(options.settings.backoffStrategy)).toEqual([300_000, 900_000, 2_700_000, 2_700_000, 2_700_000]);
  });

  it("logs completed jobs", () => {
    createDMWorker();
    m.worker.handlers.completed({ id: "j1" });
    expect(log).toHaveBeenCalledWith("[DM Worker] Job j1 completed");
  });

  it("records a failed comment job as an operational event and a worker alert", async () => {
    m.prisma.instagramAccount.findUnique.mockResolvedValue({ workspaceId: "ws_1" });
    createDMWorker();
    m.worker.handlers.failed({ id: "j2", attemptsMade: 3, data: { instagramAccountId: "ig_1", commentId: "cm_9" } }, new Error("boom"));
    await vi.waitFor(() => expect(m.recordWorkerAlert).toHaveBeenCalled());
    expect(error).toHaveBeenCalledWith("[DM Worker] Job j2 failed (attempt 3):", "boom");
    expect(m.prisma.instagramAccount.findUnique).toHaveBeenCalledWith({ where: { instagramId: "ig_1" }, select: { workspaceId: true } });
    expect(m.prisma.operationalEvent.create).toHaveBeenCalledWith({
      data: {
        workspaceId: "ws_1",
        source: "WORKER",
        level: "ERROR",
        message: "DM worker job j2 failed: boom",
        payload: { jobId: "j2", attemptsMade: 3, instagramAccountId: "ig_1", commentId: "cm_9" },
      },
    });
    expect(m.recordWorkerAlert).toHaveBeenCalledWith({ level: "error", message: "boom", jobId: "j2", instagramAccountId: "ig_1", commentId: "cm_9" });
  });

  it("records a failed job without a comment or a job at all", async () => {
    m.prisma.instagramAccount.findUnique.mockResolvedValue(null);
    createDMWorker();
    m.worker.handlers.failed({ id: "j3", attemptsMade: 1, data: { instagramAccountId: "ig_1", userId: "u", payload: "x" } }, new Error("tap"));
    await vi.waitFor(() => expect(m.recordWorkerAlert).toHaveBeenCalledTimes(1));
    expect(m.prisma.operationalEvent.create.mock.calls[0][0].data).toMatchObject({ workspaceId: null, payload: { commentId: null } });
    expect(m.recordWorkerAlert).toHaveBeenCalledWith({ level: "error", message: "tap", jobId: "j3", instagramAccountId: "ig_1", commentId: undefined });

    m.worker.handlers.failed(undefined, new Error("lost"));
    await vi.waitFor(() => expect(m.recordWorkerAlert).toHaveBeenCalledTimes(2));
    expect(m.prisma.operationalEvent.create.mock.calls[1][0].data).toEqual({
      workspaceId: null,
      source: "WORKER",
      level: "ERROR",
      message: "DM worker job unknown failed: lost",
      payload: { jobId: null, attemptsMade: null, instagramAccountId: null, commentId: null },
    });
  });

  it("never throws while recording a failure", async () => {
    m.prisma.operationalEvent.create.mockRejectedValue(new Error("db down"));
    createDMWorker();
    m.worker.handlers.failed({ id: "j4", attemptsMade: 1, data: { instagramAccountId: "ig_1", commentId: "c" } }, new Error("x"));
    await vi.waitFor(() => expect(error).toHaveBeenCalledWith("[DM Worker] Failed to record worker failure:", "db down"));
    expect(m.recordWorkerAlert).not.toHaveBeenCalled();
  });

  it("records a worker process error, and logs when that fails too", async () => {
    createDMWorker();
    m.worker.handlers.error(Object.assign(new Error("redis gone"), { name: "ConnErr" }));
    expect(error).toHaveBeenCalledWith("[DM Worker] Worker error:", "redis gone");
    expect(m.prisma.operationalEvent.create).toHaveBeenCalledWith({
      data: { source: "WORKER", level: "ERROR", message: "DM worker process error: redis gone", payload: { name: "ConnErr" } },
    });
    m.prisma.operationalEvent.create.mockRejectedValue(new MetaApiError(4, undefined, undefined, "nope"));
    m.worker.handlers.error(new Error("again"));
    await vi.waitFor(() =>
      expect(error).toHaveBeenCalledWith("[DM Worker] Failed to record worker process error:", "Meta API Error 4: nope")
    );
  });

  it("treats a job with no known name as a comment", async () => {
    m.prisma.automation.findMany.mockResolvedValue([]);
    await run({ ...commentJob(), name: undefined });
    expect(m.prisma.automation.findMany).toHaveBeenCalled();
  });
});

// ─── Comments ────────────────────────────────────────────────────────────────

describe("comment: the funnel event", () => {
  it("records every comment with its post, even when nothing matches", async () => {
    m.prisma.automation.findMany.mockResolvedValue([]);
    m.prisma.instagramAccount.findUnique.mockResolvedValue({ id: "row_1", workspaceId: "ws_1", accessToken: "enc", excludedPostCodes: [] });
    const job = commentJob({ firstSeenAt: "2026-12-09T08:00:00.000Z", source: "POLLING", originalMediaId: "organic_1" });
    await run(job);
    expect(m.recordEvent).toHaveBeenCalledWith({
      workspaceId: "ws_1",
      type: "comment.received",
      key: "comment:cm_1",
      occurredAt: new Date("2026-12-09T08:00:00.000Z"),
      actor: "person",
      origin: "meta.poll",
      instagramAccountId: "row_1",
      igsid: "u1",
      username: "sam",
      mediaId: "organic_1",
      mediaKind: "post",
      mediaPermalink: "https://www.instagram.com/p/ABC/",
      data: { comment_id: "cm_1", comment_text: "send the GUIDE please", ad_media_id: job.data.mediaId },
    });
  });

  it("uses the job's time, the webhook origin and no post when the account has no token", async () => {
    m.prisma.automation.findMany.mockResolvedValue([]);
    await run(commentJob({ commenterName: undefined, live: true }));
    const event = m.recordEvent.mock.calls[0][0];
    expect(event).toMatchObject({
      occurredAt: new Date("2026-12-10T10:00:00Z"),
      origin: "meta.webhook",
      username: null,
      mediaKind: "live",
      mediaPermalink: null,
      data: { comment_id: "cm_1", comment_text: "send the GUIDE please" },
    });
    expect(m.meta.getMediaInfo).not.toHaveBeenCalled();
  });

  it("records nothing for an account it does not know", async () => {
    m.prisma.instagramAccount.findUnique.mockResolvedValue(null);
    m.prisma.automation.findMany.mockResolvedValue([]);
    await run(commentJob());
    expect(m.recordEvent).not.toHaveBeenCalled();
  });

  it("fails the job when the account's own token cannot be decrypted", async () => {
    // Every campaign of the account would fail on the same token; the job's
    // retries and the worker-failure record surface it instead.
    m.prisma.instagramAccount.findUnique.mockResolvedValue({ id: "row_1", workspaceId: "ws_1", accessToken: "bad", excludedPostCodes: [] });
    await expect(run(commentJob())).rejects.toThrow("bad key");
    expect(m.recordEvent).not.toHaveBeenCalled();
  });

  it("a post whose details cannot be read is recorded without them, and read again next time", async () => {
    m.prisma.instagramAccount.findUnique.mockResolvedValue({ id: "row_1", workspaceId: "ws_1", accessToken: "enc", excludedPostCodes: [] });
    m.prisma.automation.findMany.mockResolvedValue([]);
    m.meta.getMediaInfo.mockRejectedValueOnce(new Error("down"));
    const job = commentJob();
    await run(job);
    expect(m.recordEvent.mock.calls[0][0]).toMatchObject({ mediaKind: null, mediaPermalink: null });
    await run(job);
    expect(m.meta.getMediaInfo).toHaveBeenCalledTimes(2);
    await run(job);
    expect(m.meta.getMediaInfo).toHaveBeenCalledTimes(2); // cached once read
  });
});

describe("comment: what is never answered", () => {
  it("logs when an excluded-post check cannot read the permalink, then carries on", async () => {
    m.prisma.instagramAccount.findUnique.mockResolvedValue({ id: "row_1", workspaceId: "ws_1", accessToken: "enc", excludedPostCodes: ["ABC"] });
    m.meta.getMediaInfo.mockResolvedValue(null);
    const job = commentJob();
    await run(job);
    expect(log).toHaveBeenCalledWith(`[DM Worker] Could not read the permalink of ${job.data.mediaId}; exclusions not checked`);
    expect(m.meta.sendPrivateReply).toHaveBeenCalled();
  });

  it("skips a campaign armed for posts newer than this one", async () => {
    m.prisma.automation.findMany.mockResolvedValue([campaign({ postsAfter: new Date("2026-12-05T00:00:00Z") })]);
    await run(commentJob());
    expect(m.meta.sendPrivateReply).not.toHaveBeenCalled();
    m.prisma.automation.findMany.mockResolvedValue([campaign({ postsAfter: new Date("2026-11-05T00:00:00Z") })]);
    await run(commentJob());
    expect(m.meta.sendPrivateReply).toHaveBeenCalledTimes(1);
  });

  it("skips a caption-gated campaign whose token cannot be read", async () => {
    m.prisma.automation.findMany.mockResolvedValue([
      campaign({ captionMustHaveKeyword: true, instagramAccount: { ...account, accessToken: "bad" } }),
    ]);
    await run(commentJob());
    expect(m.meta.getMediaInfo).not.toHaveBeenCalled();
    expect(m.prisma.dmLog.create).not.toHaveBeenCalled();
  });

  it("does nothing when the person's steps leave nothing to send", async () => {
    m.prepareForContact.mockResolvedValue(null);
    await run(commentJob());
    expect(m.prisma.dmLog.findUnique).not.toHaveBeenCalled();
    expect(m.meta.sendPrivateReply).not.toHaveBeenCalled();
  });

  it("leaves a comment alone that was already skipped for the plan limit", async () => {
    m.prisma.dmLog.findUnique.mockResolvedValue({ status: "SKIPPED_PLAN_LIMIT" });
    await run(commentJob());
    expect(m.reserveWorkspaceDMSend).not.toHaveBeenCalled();
    expect(m.prisma.dmLog.update).not.toHaveBeenCalled();
  });

  it("logs which other campaigns matched when one answers", async () => {
    m.prisma.automation.findMany.mockResolvedValue([
      campaign({ id: "late", keywords: ["PLEASE"] }),
      campaign({ id: "early", keywords: ["GUIDE"] }),
    ]);
    await run(commentJob());
    expect(log).toHaveBeenCalledWith("[DM Worker] Comment cm_1: campaign late matched too; early answers it");
    expect(m.meta.sendPrivateReply).toHaveBeenCalledTimes(1);
  });
});

describe("comment: the delivery log", () => {
  it("creates the PENDING row with the attempt number, then marks it SENT", async () => {
    await run(commentJob());
    expect(m.prisma.dmLog.findUnique).toHaveBeenCalledWith({ where: { automationId_commentId: { automationId: "c1", commentId: "cm_1" } } });
    expect(m.prisma.dmLog.create).toHaveBeenCalledWith({
      data: {
        workspaceId: "ws_1",
        automationId: "c1",
        instagramAccountId: "row_1",
        commenterId: "u1",
        commenterName: "sam",
        commentText: "send the GUIDE please",
        commentId: "cm_1",
        matchedKeyword: "GUIDE",
        status: "PENDING",
        attempts: 2,
      },
    });
    expect(m.prisma.dmLog.update).toHaveBeenCalledWith({
      where: { automationId_commentId: { automationId: "c1", commentId: "cm_1" } },
      data: { status: "SENT", dmSentAt: expect.any(Date), errorMessage: null, variant: 0 },
    });
    expect(m.reserveDMSlot).toHaveBeenCalledWith("ig_1", 0);
    expect(m.meta.sendPrivateReply).toHaveBeenCalledWith("plain_enc", "ig_1", "cm_1", "Hi sam: https://x.test/g");
  });

  it("resets an earlier failure to PENDING before trying again", async () => {
    m.prisma.dmLog.findUnique.mockResolvedValue({ status: "FAILED" });
    await run(commentJob());
    expect(m.prisma.dmLog.create).not.toHaveBeenCalled();
    expect(dmLogUpdates()[0]).toEqual({ status: "PENDING", attempts: 2, matchedKeyword: "GUIDE", errorMessage: null });
    expect(dmLogUpdates()[1]).toMatchObject({ status: "SENT" });
  });

  it("logs a token that cannot be decrypted as FAILED and sends nothing", async () => {
    m.prisma.automation.findMany.mockResolvedValue([campaign({ instagramAccount: { ...account, accessToken: "bad" } })]);
    await run(commentJob());
    expect(m.prisma.dmLog.upsert).toHaveBeenCalledWith({
      where: { automationId_commentId: { automationId: "c1", commentId: "cm_1" } },
      create: {
        workspaceId: "ws_1",
        automationId: "c1",
        instagramAccountId: "row_1",
        commenterId: "u1",
        commenterName: "sam",
        commentText: "send the GUIDE please",
        commentId: "cm_1",
        matchedKeyword: "GUIDE",
        status: "FAILED",
        errorMessage: "Failed to decrypt Instagram access token",
      },
      update: { status: "FAILED", errorMessage: "Failed to decrypt Instagram access token" },
    });
    expect(m.reserveWorkspaceDMSend).not.toHaveBeenCalled();
  });

  it("writes the plan-limit skip with the limit", async () => {
    m.reserveWorkspaceDMSend.mockResolvedValue({ allowed: false, limit: 100, periodStart: PERIOD });
    await run(commentJob());
    expect(dmLogUpdates()).toContainEqual({ status: "SKIPPED_PLAN_LIMIT", matchedKeyword: "GUIDE", errorMessage: "Monthly DM limit reached (100)" });
    expect(m.releaseWorkspaceDMReservation).not.toHaveBeenCalled();
  });
});

describe("comment: rate limits", () => {
  it("releases the month's reservation, logs FAILED and rethrows when the hourly check itself fails", async () => {
    m.reserveDMSlot.mockRejectedValue(new Error("redis down"));
    await expect(run(commentJob({ requeueAttempt: 2 }))).rejects.toThrow("redis down");
    expect(m.reserveDMSlot).toHaveBeenCalledWith("ig_1", 2);
    expect(m.releaseWorkspaceDMReservation).toHaveBeenCalledWith("ws_1", PERIOD);
    expect(dmLogUpdates()).toContainEqual({ status: "FAILED", attempts: 2, errorMessage: "redis down" });
    expect(m.meta.sendPrivateReply).not.toHaveBeenCalled();
  });

  it("writes the exact skip and requeue rows", async () => {
    m.reserveDMSlot.mockResolvedValue({ allowed: false, shouldSkip: true, shouldRequeue: false, requeueDelayMs: 0 });
    await run(commentJob());
    expect(dmLogUpdates()).toContainEqual({ status: "SKIPPED_RATE_LIMIT", matchedKeyword: "GUIDE", errorMessage: "Hourly Instagram DM rate limit reached" });

    m.prisma.dmLog.update.mockClear();
    m.reserveDMSlot.mockResolvedValue({ allowed: false, shouldSkip: false, shouldRequeue: true, requeueDelayMs: 1234 });
    const job = commentJob({ requeueAttempt: 1 });
    await run(job);
    expect(dmLogUpdates()).toContainEqual({ status: "PENDING", matchedKeyword: "GUIDE", errorMessage: "Hourly rate limit hit; retry scheduled" });
    expect(m.queueAdd).toHaveBeenCalledWith("process-comment", { ...job.data, requeueAttempt: 2 }, { delay: 1234, jobId: "comment_ig_1_cm_1_retry_2" });
    expect(m.meta.sendPrivateReply).not.toHaveBeenCalled();
  });

  it("still sends when the limiter refuses without asking to skip or requeue", async () => {
    m.reserveDMSlot.mockResolvedValue({ allowed: false, shouldSkip: false, shouldRequeue: false, requeueDelayMs: 0 });
    await run(commentJob());
    expect(m.releaseWorkspaceDMReservation).toHaveBeenCalledWith("ws_1", PERIOD);
    expect(m.meta.sendPrivateReply).toHaveBeenCalled();
  });
});

describe("comment: the public reply leg", () => {
  it("posts the single public reply message, rendered, and stores it", async () => {
    m.prisma.automation.findMany.mockResolvedValue([campaign({ publicReplyEnabled: true, publicReplyMessage: "Sent, {username}!" })]);
    await run(commentJob());
    expect(m.prisma.dmLog.findMany).toHaveBeenCalledWith({
      where: { automationId: "c1", publicReplyText: { not: null } },
      orderBy: { createdAt: "desc" },
      take: 40,
      select: { publicReplyText: true },
    });
    expect(m.meta.sendCommentReply).toHaveBeenCalledWith("plain_enc", "cm_1", "Sent, sam!");
    expect(dmLogUpdates()).toContainEqual({ publicReplySentAt: expect.any(Date), publicReplyError: null, publicReplyText: "Sent, sam!" });
    // The public reply goes before the DM.
    expect(m.meta.sendCommentReply.mock.invocationCallOrder[0]).toBeLessThan(m.meta.sendPrivateReply.mock.invocationCallOrder[0]);
  });

  it("records a failed public reply and still sends the DM", async () => {
    m.prisma.automation.findMany.mockResolvedValue([campaign({ publicReplyEnabled: true, publicReplyMessages: ["Sent!"] })]);
    m.meta.sendCommentReply.mockRejectedValue(new Error("comment gone"));
    await run(commentJob());
    expect(error).toHaveBeenCalledWith("[DM Worker] Public comment reply failed:", "comment gone");
    expect(dmLogUpdates()).toContainEqual({ publicReplyError: "comment gone" });
    expect(m.meta.sendPrivateReply).toHaveBeenCalled();
  });

  it("a failed write of the public reply error is swallowed", async () => {
    m.prisma.automation.findMany.mockResolvedValue([campaign({ publicReplyEnabled: true, publicReplyMessages: ["Sent!"] })]);
    m.meta.sendCommentReply.mockRejectedValue(new Error("comment gone"));
    m.prisma.dmLog.update.mockImplementation(async (a: { data: Record<string, unknown> }) => {
      if ("publicReplyError" in a.data && !("publicReplySentAt" in a.data)) throw new Error("db");
      return {};
    });
    await expect(run(commentJob())).resolves.toBeUndefined();
  });

  it("comes back to post a public reply the first pass missed, without sending the DM again", async () => {
    m.prisma.automation.findMany.mockResolvedValue([campaign({ publicReplyEnabled: true, publicReplyMessages: ["Sent!"] })]);
    m.prisma.dmLog.findUnique.mockResolvedValue({ status: "SENT", publicReplySentAt: null });
    await run(commentJob());
    expect(m.meta.sendCommentReply).toHaveBeenCalledWith("plain_enc", "cm_1", "Sent!");
    expect(dmLogUpdates()).toEqual([{ publicReplySentAt: expect.any(Date), publicReplyError: null, publicReplyText: "Sent!" }]);
    expect(m.reserveWorkspaceDMSend).not.toHaveBeenCalled();
    expect(m.meta.sendPrivateReply).not.toHaveBeenCalled();
  });

  it("never posts a public reply twice", async () => {
    m.prisma.automation.findMany.mockResolvedValue([campaign({ publicReplyEnabled: true, publicReplyMessages: ["Sent!"] })]);
    m.prisma.dmLog.findUnique.mockResolvedValue({ status: "FAILED", publicReplySentAt: new Date() });
    await run(commentJob());
    expect(m.meta.sendCommentReply).not.toHaveBeenCalled();
    expect(m.meta.sendPrivateReply).toHaveBeenCalled();
  });

  it("uses the rotation when the plan lacks smart replies, and writes the model reply with the person's context when it has them", async () => {
    const c = campaign({ publicReplyEnabled: true, publicReplyMessages: ["Sent!"], smartPublicReplyEnabled: true });
    m.prisma.automation.findMany.mockResolvedValue([c]);
    m.workspaceHas.mockResolvedValue(false);
    await run(commentJob());
    expect(m.writePublicReply).not.toHaveBeenCalled();
    expect(m.meta.sendCommentReply).toHaveBeenCalledWith("plain_enc", "cm_1", "Sent!");

    m.workspaceHas.mockResolvedValue(true);
    m.prisma.instagramAccount.findUnique.mockImplementation(async (a: { select?: { name?: boolean } }) =>
      a.select?.name ? { name: null, username: "brand" } : { id: "row_1", workspaceId: "ws_1", accessToken: null, excludedPostCodes: [] }
    );
    m.writePublicReply.mockResolvedValue("Written for you");
    await run(commentJob());
    expect(m.workspaceHas).toHaveBeenCalledWith("ws_1", "smart_replies");
    expect(m.loadRecord).toHaveBeenCalledWith({ workspaceId: "ws_1", instagramAccountId: "row_1", igsid: "u1" });
    expect(m.writePublicReply).toHaveBeenCalledWith({
      username: "sam",
      commentText: "send the GUIDE please",
      post: { caption: "a post" },
      thread: null,
      onUsage: expect.any(Function),
      brandVoice: null,
      accountName: "brand",
      personBrief: "brief",
      said: ["Told you"],
      used: [],
    });
    expect(m.meta.sendCommentReply).toHaveBeenLastCalledWith("plain_enc", "cm_1", "Written for you");
  });

  it("writes without the person's record when it cannot be read", async () => {
    m.prisma.automation.findMany.mockResolvedValue([campaign({ publicReplyEnabled: true, publicReplyMessages: ["Sent!"], smartPublicReplyEnabled: true })]);
    m.loadRecord.mockRejectedValue(new Error("no record"));
    await run(commentJob());
    expect(log).toHaveBeenCalledWith("[DM Worker] Person context not read:", "no record");
    expect(m.writePublicReply).toHaveBeenCalledWith(expect.objectContaining({ accountName: null, personBrief: undefined, said: [] }));
  });
});

describe("comment: what the one private reply carries", () => {
  it("an opening DM without a follow gate routes its button to the reveal", async () => {
    m.prisma.automation.findMany.mockResolvedValue([
      campaign({ openingDmEnabled: true, openingDmMessage: "Hey {username}", openingDmButtonLabel: "Send it", requireFollow: false }),
    ]);
    await run(commentJob());
    expect(m.meta.sendPrivateReplyWithButton).toHaveBeenCalledWith("plain_enc", "ig_1", "cm_1", "Hey sam", "Send it", "reveal:c1");
  });

  it("an opening DM needs its message and its button label", async () => {
    m.prisma.automation.findMany.mockResolvedValue([campaign({ openingDmEnabled: true, openingDmMessage: "Hey", openingDmButtonLabel: "" })]);
    await run(commentJob());
    expect(m.meta.sendPrivateReplyWithButton).not.toHaveBeenCalled();
    expect(m.meta.sendPrivateReply).toHaveBeenCalled();
  });

  it("prompts with the default words when follow status cannot be read, and records only real answers", async () => {
    m.prisma.automation.findMany.mockResolvedValue([campaign({ requireFollow: true })]);
    m.meta.getUserFollowStatus.mockResolvedValue(null);
    await run(commentJob());
    expect(m.meta.sendPrivateReplyWithButton).toHaveBeenCalledWith(
      "plain_enc",
      "ig_1",
      "cm_1",
      "one quick thing before i send it: follow the account, then tap the button and the link is yours",
      "i'm following",
      "followcheck:c1"
    );
    expect(m.recordEvent.mock.calls.filter((c) => String(c[0].type).startsWith("follow."))).toEqual([]);
  });

  it("records the follow gate's answer once per answer per hour", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-12-10T14:25:00Z"));
    try {
      m.prisma.automation.findMany.mockResolvedValue([campaign({ requireFollow: true })]);
      m.meta.getUserFollowStatus.mockResolvedValue(false);
      await run(commentJob());
      expect(m.meta.getUserFollowStatus).toHaveBeenCalledWith("plain_enc", "u1");
      expect(m.recordEvent).toHaveBeenCalledWith({
        workspaceId: "ws_1",
        type: "follow.missing",
        key: "follow:c1:u1:no:2026-12-10T14",
        occurredAt: new Date("2026-12-10T14:25:00Z"),
        actor: "system",
        origin: "worker",
        instagramAccountId: "row_1",
        automationId: "c1",
        igsid: "u1",
      });
      m.meta.getUserFollowStatus.mockResolvedValue(true);
      await run(commentJob());
      expect(m.recordEvent).toHaveBeenCalledWith(expect.objectContaining({ type: "follow.confirmed", key: "follow:c1:u1:yes:2026-12-10T14" }));
    } finally {
      vi.useRealTimers();
    }
  });

  it("asks for the email in the private reply and waits for the answer", async () => {
    m.prisma.automation.findMany.mockResolvedValue([campaign({ leadCaptureEnabled: true, trackedLinks: [{ slug: "s", label: null, destinationUrl: "https://x" }] })]);
    await run(commentJob());
    expect(m.meta.sendPrivateReply).toHaveBeenCalledWith(
      "plain_enc",
      "ig_1",
      "cm_1",
      "Before I send it over, what's the best email for you? I'll send the link there too."
    );
    expect(m.contacts.setAwaitingLead).toHaveBeenCalledWith("row_1", "u1", "c1");
    expect(m.meta.sendPrivateReplyWithLinkButton).not.toHaveBeenCalled();
    expect(dmLogUpdates()).toContainEqual(expect.objectContaining({ status: "SENT" }));
  });

  it("the inline fallback keeps every link, the extra ones on their own lines", async () => {
    m.prisma.automation.findMany.mockResolvedValue([
      campaign({
        dmMessage: "Here {link}",
        trackedLinks: [
          { slug: "one", label: "A", destinationUrl: "https://a" },
          { slug: "two", label: "B", destinationUrl: "https://b" },
        ],
      }),
    ]);
    m.meta.sendPrivateReplyWithLinkButton.mockRejectedValue(new Error("template not allowed"));
    await run(commentJob());
    expect(log).toHaveBeenCalledWith("[DM Worker] Button template rejected, falling back to inline link:", "template not allowed");
    const text = m.meta.sendPrivateReply.mock.calls[0][3] as string;
    const lines = text.split("\n");
    expect(lines).toHaveLength(2);
    expect(lines[0]).toMatch(/^Here http:\/\/localhost:3000\/r\/one/);
    expect(lines[1]).toMatch(/^http:\/\/localhost:3000\/r\/two/);
  });

  it("reports the button error when the text fallback fails too", async () => {
    m.prisma.automation.findMany.mockResolvedValue([campaign({ trackedLinks: [{ slug: "one", label: null, destinationUrl: "https://a" }] })]);
    m.meta.sendPrivateReplyWithLinkButton.mockRejectedValue(new Error("template not allowed"));
    m.meta.sendPrivateReply.mockRejectedValue(new Error("invalid for a private reply"));
    await expect(run(commentJob())).rejects.toThrow("template not allowed");
    expect(dmLogUpdates()).toContainEqual({ status: "FAILED", attempts: 2, errorMessage: "template not allowed" });
  });

  it.each([
    ["an expired token", () => new TokenExpiredError("expired")],
    ["a rate limit", () => new RateLimitError("slow down")],
    ["a closed window", () => new Error("sent outside of allowed window")],
    ["an unknown person", () => new Error("The requested user cannot be found")],
  ])("never retries %s as plain text", async (_name, make) => {
    m.prisma.automation.findMany.mockResolvedValue([campaign({ trackedLinks: [{ slug: "one", label: null, destinationUrl: "https://a" }] })]);
    m.meta.sendPrivateReplyWithLinkButton.mockRejectedValue(make());
    await expect(run(commentJob())).rejects.toThrow();
    expect(m.meta.sendPrivateReply).not.toHaveBeenCalled();
    expect(m.releaseWorkspaceDMReservation).toHaveBeenCalledWith("ws_1", PERIOD);
  });

  it("formats Meta errors with their code in the log row", async () => {
    m.meta.sendPrivateReply.mockRejectedValue(new MetaApiError(10, undefined, undefined, "no permission"));
    await expect(run(commentJob())).rejects.toThrow("no permission");
    expect(dmLogUpdates()).toContainEqual({ status: "FAILED", attempts: 2, errorMessage: "Meta API Error 10: no permission" });
  });

  it("button titles fall back from the campaign label to the link's own, then to Open link", async () => {
    m.prisma.automation.findMany.mockResolvedValue([
      campaign({
        linkButtonLabel: null,
        trackedLinks: [
          { slug: "a", label: null, destinationUrl: "https://a" },
          { slug: "b", label: "Two", destinationUrl: "https://b" },
          { slug: "c", label: null, destinationUrl: "https://c" },
          { slug: "d", label: "Four", destinationUrl: "https://d" },
        ],
      }),
    ]);
    await run(commentJob());
    const buttons = m.meta.sendPrivateReplyWithLinkButton.mock.calls[0][4] as { title: string }[];
    expect(buttons.map((b) => b.title)).toEqual(["Open link", "Two", "Open link"]);
    expect(m.meta.sendPrivateReplyWithLinkButton.mock.calls[0][3]).toBe("Hi sam: https://x.test/g");
  });

  it("a cards-only campaign also gets the files button, with the default title", async () => {
    m.prisma.automation.findMany.mockResolvedValue([campaign({ dmCards: [{ title: "Card" }], attachmentButtonLabel: "  " })]);
    await run(commentJob());
    expect(m.meta.sendPrivateReplyWithButton).toHaveBeenCalledWith("plain_enc", "ig_1", "cm_1", "Hi sam: https://x.test/g", "Send it here", "files:c1");
  });

  it("tags never fail a sent DM", async () => {
    m.prisma.automation.findMany.mockResolvedValue([campaign({ addTags: ["a"] })]);
    m.contacts.tagContact.mockRejectedValue(new Error("tag db"));
    await run(commentJob());
    expect(log).toHaveBeenCalledWith("[DM Worker] Tags not saved:", "tag db");
    expect(m.contacts.tagContact).toHaveBeenCalledWith("row_1", "u1", ["a"], undefined, []);
  });

  it("does not tag when the campaign has no tags", async () => {
    await run(commentJob());
    expect(m.contacts.tagContact).not.toHaveBeenCalled();
  });
});

describe("comment: smart replies", () => {
  const smart = (over: Record<string, unknown> = {}) => campaign({ smartRepliesEnabled: true, smartResourceDescription: "the guide", ...over });

  it("gives the model the thread a reply sits in, and the post an ad was made from", async () => {
    m.prisma.automation.findMany.mockResolvedValue([smart()]);
    m.meta.getCommentThread.mockResolvedValue([
      { fromId: "u9", username: "ana", text: "Is this real?" },
      { fromId: "ig_1", username: "brand", text: "It is." },
    ]);
    await run(commentJob({ parentId: "cm_0", mediaId: "ad_1", originalMediaId: "media_real" }));
    expect(m.meta.getCommentThread).toHaveBeenCalledWith("plain_enc", "cm_0", "cm_1");
    expect(m.decideSmartReply.mock.calls[0][0]).toMatchObject({
      mediaId: "media_real",
      thread: [{ from: "ana", text: "Is this real?" }, { from: "us", text: "It is." }],
    });
  });

  it("tells the owner at once when a comment invites them somewhere", async () => {
    m.prisma.automation.findMany.mockResolvedValue([smart()]);
    m.decideSmartReply.mockResolvedValue({ ...smartDecision, publicReply: "My knees read that and left the room", ownerAsk: "Wants a football rematch" });
    await run(commentJob({ commentText: "rematch?" }));
    expect(m.openEscalation).toHaveBeenCalledWith(
      expect.objectContaining({ channel: "comment", reason: "commitment", message: "rematch?", ownerQuestion: "Wants a football rematch", eventKey: "comment:cm_1", draft: null, sentMeanwhile: "My knees read that and left the room" })
    );
  });

  it("answers without the thread when Instagram does not return it", async () => {
    m.prisma.automation.findMany.mockResolvedValue([smart()]);
    m.meta.getCommentThread.mockRejectedValue(new Error("gone"));
    await run(commentJob({ parentId: "cm_0" }));
    expect(m.decideSmartReply.mock.calls[0][0]).toMatchObject({ post: { caption: "a post" }, thread: null });
  });

  it("asks the model with the campaign, the account and the person, and stores its decision", async () => {
    m.prisma.automation.findMany.mockResolvedValue([smart()]);
    m.prisma.smartReply.findMany.mockImplementation(async (a: { where: { commentId?: string } }) => (a.where.commentId ? [] : [{ publicReply: "Earlier" }]));
    m.prisma.instagramAccount.findUnique.mockImplementation(async (a: { select?: { name?: boolean } }) =>
      a.select?.name ? { name: "Brand", username: "brand" } : { id: "row_1", workspaceId: "ws_1", accessToken: null, excludedPostCodes: [] }
    );
    await run(commentJob());
    expect(m.prisma.smartReply.findMany).toHaveBeenCalledWith({ where: { commentId: "cm_1", automationId: "c1" } });
    expect(m.prisma.smartReply.findMany).toHaveBeenCalledWith({
      where: { instagramAccountId: "row_1", publicReply: { not: null }, status: { in: ["SENT", "APPROVED"] }, mediaId: expect.stringMatching(/^media_/) },
      orderBy: { createdAt: "desc" },
      take: 12,
      select: { publicReply: true },
    });
    expect(m.decideSmartReply).toHaveBeenCalledWith(
      {
        commentText: "send the GUIDE please",
        mediaId: expect.stringMatching(/^media_/),
        post: { caption: "a post" },
        thread: null,
        onUsage: expect.any(Function),
        commenterName: "sam",
        keywords: ["GUIDE"],
        offers: [],
        igUserId: "ig_1",
        brandVoice: null,
        accountName: "Brand",
        personBrief: "brief",
        said: ["Told you"],
        knows: expect.any(Array),
        resourceDescription: "the guide",
        recentReplies: ["Earlier"],
        provider: "gemini",
        dailyLimit: 50,
      },
      { store: true }
    );
    const reading = {
      category: "keyword_in_sentence",
      source: "model",
      provider: "gemini",
      publicReply: "On its way!",
      dmOpener: "Here you go.",
      sendResource: true,
      status: "SENT",
      note: null,
      evidence: { why: null, events: ["e1"], memory: ["mem_1"], knowledge: expect.any(Array) },
    };
    expect(m.prisma.smartReply.upsert).toHaveBeenCalledWith({
      where: { automationId_commentId: { automationId: "c1", commentId: "cm_1" } },
      create: {
        workspaceId: "ws_1",
        instagramAccountId: "row_1",
        automationId: "c1",
        commentId: "cm_1",
        mediaId: expect.any(String),
        commenterId: "u1",
        commenterName: "sam",
        commentText: "send the GUIDE please",
        ...reading,
      },
      update: reading,
    });
    expect(m.prisma.dmLog.create.mock.calls[0][0].data.matchedKeyword).toBe("GUIDE");
  });

  it("sends once the approvals asked for have been given", async () => {
    m.prisma.automation.findMany.mockResolvedValue([smart({ smartApprovalFirstN: 3 })]);
    m.prisma.smartReply.count.mockResolvedValue(3);
    await run(commentJob());
    expect(m.prisma.smartReply.count).toHaveBeenCalledWith({ where: { automationId: "c1", approvedAt: { not: null } } });
    expect(m.prisma.smartReply.upsert.mock.calls[0][0].create.status).toBe("SENT");
    expect(m.meta.sendPrivateReply).toHaveBeenCalled();
  });

  it("never holds the campaign's own templates for approval", async () => {
    m.prisma.automation.findMany.mockResolvedValue([smart({ smartApprovalFirstN: 3 })]);
    m.decideSmartReply.mockResolvedValue({ ...smartDecision, source: "keyword" });
    await run(commentJob());
    expect(m.prisma.smartReply.count).not.toHaveBeenCalled();
    expect(m.prisma.smartReply.upsert.mock.calls[0][0].create.status).toBe("SENT");
  });

  it("acts on an approved decision exactly as approved, with no provider when none was stored", async () => {
    m.prisma.automation.findMany.mockResolvedValue([smart({ openingDmEnabled: true, openingDmMessage: "Open", openingDmButtonLabel: "Go" })]);
    m.prisma.smartReply.findMany.mockResolvedValue([{
      automationId: "c1",
      status: "APPROVED",
      category: "question",
      sendResource: true,
      publicReply: "Approved words",
      dmOpener: "Approved opener",
      source: "model",
      provider: null,
    }]);
    await run(commentJob());
    expect(m.meta.sendCommentReply).toHaveBeenCalledWith("plain_enc", "cm_1", "Approved words");
    expect(m.meta.sendPrivateReplyWithButton).toHaveBeenCalledWith("plain_enc", "ig_1", "cm_1", "Approved opener\n\nOpen", "Go", "reveal:c1");
  });

  it("the opener leads the lead question and the link message too", async () => {
    m.prisma.automation.findMany.mockResolvedValue([smart({ leadCaptureEnabled: true, leadCapturePrompt: "Email {username}?" })]);
    await run(commentJob());
    expect(m.meta.sendPrivateReply).toHaveBeenCalledWith("plain_enc", "ig_1", "cm_1", "Here you go.\n\nEmail sam?");

    m.prisma.automation.findMany.mockResolvedValue([smart({ trackedLinks: [{ slug: "s", label: "L", destinationUrl: "https://x" }] })]);
    await run(commentJob());
    expect(m.meta.sendPrivateReplyWithLinkButton).toHaveBeenCalledWith("plain_enc", "ig_1", "cm_1", "Here you go.\n\nHi sam: https://x.test/g", expect.any(Array));
  });

  it("with no keyword in the comment, it is read once for every campaign and the one asked for answers", async () => {
    m.prisma.automation.findMany.mockResolvedValue([
      smart({ id: "sheet", keywords: ["ZZZ"], smartResourceDescription: "the sheet" }),
      smart({ id: "book", keywords: ["YYY"], smartResourceDescription: "the book" }),
      smart({ id: "engage", keywords: [] }),
    ]);
    m.decideSmartReply.mockResolvedValue({ ...smartDecision, matchedKeyword: null, offerId: "book" });
    await run(commentJob({ commentText: "can I have that thing to read?" }));
    expect(m.decideSmartReply).toHaveBeenCalledTimes(1);
    expect(m.decideSmartReply.mock.calls[0][0]).toMatchObject({
      keywords: [],
      offers: [{ id: "sheet", keywords: ["ZZZ"], description: "the sheet" }, { id: "book", keywords: ["YYY"], description: "the book" }],
    });
    expect(m.prisma.smartReply.upsert.mock.calls.map((c) => c[0].create.automationId)).toEqual(["book"]);
    expect(m.prisma.dmLog.create.mock.calls.map((c) => c[0].data.automationId)).toEqual(["book"]);
    expect(m.meta.sendPrivateReply).toHaveBeenCalledTimes(1);
  });

  it("does nothing when the reading says to leave it", async () => {
    m.prisma.automation.findMany.mockResolvedValue([smart({ keywords: ["ZZZ"] }), smart({ id: "engage", keywords: [] })]);
    m.decideSmartReply.mockResolvedValue({ ...smartDecision, ignore: true, category: "spam", sendResource: false });
    await run(commentJob({ commentText: "hello there" }));
    expect(m.decideSmartReply).toHaveBeenCalledTimes(1);
    expect(m.prisma.dmLog.create).not.toHaveBeenCalled();
  });

  /** What an earlier pass left, as the reader finds it. */
  const stored = (over: Record<string, unknown>) =>
    m.prisma.smartReply.findMany.mockImplementation(async (a: { where: { commentId?: string } }) =>
      a.where.commentId
        ? [{ id: "sr_1", automationId: "engage", commentId: "cm_1", status: "IGNORED", category: "chat", source: "model", publicReply: null, dmOpener: null, sendResource: false, provider: null, note: null, updatedAt: new Date(Date.now() - 3600_000), ...over }]
        : []
    );
  const chat = { ...smartDecision, category: "chat", sendResource: false, publicReply: "Love this", matchedKeyword: null };

  it("reads again a comment an earlier pass left in silence, and answers it", async () => {
    m.prisma.automation.findMany.mockResolvedValue([smart({ id: "engage", keywords: [] })]);
    m.decideSmartReply.mockResolvedValue(chat);
    stored({});
    await run(commentJob({ commentText: "so good" }));
    expect(m.meta.sendCommentReply).toHaveBeenCalledWith("plain_enc", "cm_1", "Love this");
  });

  it("never reads again spam, a rejected reply, or one another campaign sent", async () => {
    m.prisma.automation.findMany.mockResolvedValue([smart({ id: "engage", keywords: [] })]);
    m.prisma.dmLog.findUnique.mockResolvedValue({ status: "SENT", publicReplySentAt: new Date() });
    for (const over of [{ category: "spam" }, { status: "REJECTED" }, { status: "SENT", automationId: "c1", publicReply: "Hi" }]) {
      stored(over);
      await run(commentJob({ commentText: "so good" }));
    }
    expect(m.decideSmartReply).not.toHaveBeenCalled();
    expect(m.meta.sendCommentReply).not.toHaveBeenCalled();
  });

  it("a public reply Instagram refused is marked failed, the owner is told, and the same words go out later", async () => {
    m.prisma.automation.findMany.mockResolvedValue([smart({ id: "engage", keywords: [] })]);
    m.decideSmartReply.mockResolvedValue(chat);
    m.meta.sendCommentReply.mockRejectedValueOnce(new Error("limit"));
    await run(commentJob({ commentText: "so good" }));
    expect(m.prisma.smartReply.updateMany).toHaveBeenCalledWith({
      where: { automationId: "engage", commentId: "cm_1", status: { in: ["SENT", "APPROVED"] } },
      data: { status: "FAILED", note: "not posted: limit" },
    });
    expect(m.notifyWorkspace).toHaveBeenCalledWith("ws_1", "failures", expect.objectContaining({ title: "A public reply did not post" }), "failures");

    stored({ status: "FAILED", publicReply: "Love this" });
    m.prisma.dmLog.findUnique.mockResolvedValue({ status: "SKIPPED_NO_MATCH", publicReplySentAt: null });
    await run(commentJob({ commentText: "so good" }));
    expect(m.decideSmartReply).toHaveBeenCalledTimes(1);
    expect(m.meta.sendCommentReply).toHaveBeenLastCalledWith("plain_enc", "cm_1", "Love this");
    expect(m.prisma.smartReply.update).toHaveBeenCalledWith({ where: { id: "sr_1" }, data: { status: "SENT", note: null } });
  });

  it("a DM that failed goes out on the queue's next try, without a second public reply", async () => {
    m.prisma.automation.findMany.mockResolvedValue([smart()]);
    stored({ automationId: "c1", status: "SENT", category: "keyword_in_sentence", sendResource: true, publicReply: "On its way!", dmOpener: "Here you go.", updatedAt: new Date(Date.now() - 5 * 60_000) });
    m.prisma.dmLog.findUnique.mockResolvedValue({ status: "FAILED", publicReplySentAt: new Date() });
    await run(commentJob());
    expect(m.decideSmartReply).not.toHaveBeenCalled();
    expect(m.meta.sendCommentReply).not.toHaveBeenCalled();
    expect(m.meta.sendPrivateReply).toHaveBeenCalledTimes(1);
  });

  it("a job still sending the same comment is not raced", async () => {
    m.prisma.automation.findMany.mockResolvedValue([smart()]);
    stored({ automationId: "c1", status: "SENT", sendResource: true, publicReply: "On its way!", updatedAt: new Date() });
    m.prisma.dmLog.findUnique.mockResolvedValue({ status: "PENDING", publicReplySentAt: null });
    await run(commentJob());
    expect(m.meta.sendPrivateReply).not.toHaveBeenCalled();
    expect(m.meta.sendCommentReply).not.toHaveBeenCalled();
  });

  it("tells the owner about a reply held for their OK, and notes the day's limit once", async () => {
    m.prisma.automation.findMany.mockResolvedValue([smart({ id: "engage", keywords: [], smartApprovalFirstN: 3 })]);
    m.decideSmartReply.mockResolvedValue(chat);
    await run(commentJob({ commentText: "so good" }));
    expect(m.meta.sendCommentReply).not.toHaveBeenCalled();
    expect(m.notifyWorkspace).toHaveBeenCalledWith("ws_1", "holds", expect.objectContaining({ title: "A reply to @sam is waiting for your OK" }), "held-replies");

    m.decideSmartReply.mockResolvedValue({ ...chat, ignore: true, publicReply: null, source: "fallback", note: "daily smart-reply budget reached" });
    await run(commentJob({ commentText: "so good" }));
    expect(m.prisma.operationalEvent.create).toHaveBeenCalledWith({ data: expect.objectContaining({ workspaceId: "ws_1", message: expect.stringContaining("50 smart replies a day") }) });
  });

  it("a model outage on the keyword campaign itself queues a retry with the original first-seen time", async () => {
    m.prisma.automation.findMany.mockResolvedValue([smart()]);
    m.decideSmartReply.mockResolvedValue({ ...smartDecision, source: "fallback", note: "model unavailable: 429", sendResource: false });
    const job = commentJob({ smartRetry: 2, firstSeenAt: new Date(Date.now() - 3600_000).toISOString() });
    await run(job);
    expect(m.queueAdd).toHaveBeenCalledWith(
      "process-comment",
      { ...job.data, smartRetry: 3 },
      { delay: 900_000, jobId: "comment_retry_cm_1_3" }
    );
  });

  it("a fallback that still sends the resource is not an outage", async () => {
    m.prisma.automation.findMany.mockResolvedValue([smart()]);
    m.decideSmartReply.mockResolvedValue({ ...smartDecision, source: "fallback", note: "model unavailable: 429", sendResource: true, publicReply: null, dmOpener: null });
    await run(commentJob());
    expect(m.queueAdd).not.toHaveBeenCalled();
    expect(m.meta.sendPrivateReply).toHaveBeenCalledWith("plain_enc", "ig_1", "cm_1", "Hi sam: https://x.test/g");
  });

  it("logs when it gives up on a comment the model never got to", async () => {
    m.prisma.automation.findMany.mockResolvedValue([smart({ keywords: [], matchAnyPost: true })]);
    m.decideSmartReply.mockResolvedValue({ ...smartDecision, source: "fallback", note: "model unavailable: 429", sendResource: false });
    await run(commentJob({ firstSeenAt: new Date(Date.now() - 6 * 3600_000).toISOString() }));
    expect(log).toHaveBeenCalledWith("[DM Worker] Smart reply dropped for cm_1: no model for 6 hours");
    expect(m.queueAdd).not.toHaveBeenCalled();
  });

  it("the engagement campaign answers in public when no keyword campaign did", async () => {
    m.prisma.automation.findMany.mockResolvedValue([campaign({ keywords: ["ZZZ"] }), smart({ id: "engage", keywords: [] })]);
    m.decideSmartReply.mockResolvedValue({ ...smartDecision, category: "chat", sendResource: false, publicReply: "Love this" });
    await run(commentJob({ commentText: "so good" }));
    expect(m.meta.sendCommentReply).toHaveBeenCalledWith("plain_enc", "cm_1", "Love this");
    expect(m.meta.sendPrivateReply).not.toHaveBeenCalled();
    expect(dmLogUpdates()).toContainEqual({ status: "SKIPPED_NO_MATCH", errorMessage: "Smart reply (chat): public reply only, no DM" });
  });
});

// ─── Button taps ─────────────────────────────────────────────────────────────

describe("postback", () => {
  it("does nothing for a payload it does not know, after opening the window", async () => {
    await run(postbackJob({ payload: "something:else" }));
    expect(m.contacts.recordInbound).toHaveBeenCalledWith("ig_1", "u1");
    expect(m.prisma.automation.findFirst).not.toHaveBeenCalled();
  });

  it("a read fallback does not open the window", async () => {
    await run(postbackJob({ fallback: true }));
    expect(m.contacts.recordInbound).not.toHaveBeenCalled();
  });

  it("ignores a campaign of another account, an inactive one, or one without a token", async () => {
    m.prisma.automation.findFirst.mockResolvedValueOnce(campaign({ instagramAccount: { ...account, instagramId: "other" } }));
    await run(postbackJob());
    m.prisma.automation.findFirst.mockResolvedValueOnce(null);
    await run(postbackJob());
    m.prisma.automation.findFirst.mockResolvedValueOnce(campaign({ instagramAccount: { ...account, accessToken: null } }));
    await run(postbackJob());
    m.prisma.automation.findFirst.mockResolvedValueOnce(campaign({ instagramAccount: { ...account, accessToken: "bad" } }));
    await run(postbackJob());
    expect(m.prisma.automation.findFirst).toHaveBeenCalledWith({
      where: { id: "c1", isActive: true },
      include: {
        instagramAccount: true,
        workspace: true,
        trackedLinks: { select: { slug: true, label: true, destinationUrl: true }, orderBy: { createdAt: "asc" } },
      },
    });
    expect(m.reserveWorkspaceDMSend).not.toHaveBeenCalled();
    expect(m.meta.sendDirectMessage).not.toHaveBeenCalled();
    expect(m.prisma.dmLog.upsert).not.toHaveBeenCalled();
  });

  it("re-prompts a non-follower who tapped, with the default words, spending nothing", async () => {
    m.prisma.automation.findFirst.mockResolvedValue(campaign({ requireFollow: true }));
    m.meta.getUserFollowStatus.mockResolvedValue(false);
    await run(postbackJob({ payload: "followcheck:c1" }));
    expect(m.meta.sendDirectMessageWithButton).toHaveBeenCalledWith(
      "plain_enc",
      "ig_1",
      "u1",
      "one quick thing before i send it: follow the account, then tap the button and the link is yours",
      "i'm following",
      "followcheck:c1"
    );
    expect(m.reserveWorkspaceDMSend).not.toHaveBeenCalled();
  });

  it("a re-prompt that fails is logged, not thrown", async () => {
    m.prisma.automation.findFirst.mockResolvedValue(campaign({ requireFollow: true }));
    m.meta.getUserFollowStatus.mockResolvedValue(false);
    m.meta.sendDirectMessageWithButton.mockRejectedValue(new Error("nope"));
    await expect(run(postbackJob({ payload: "followcheck:c1" }))).resolves.toBeUndefined();
    expect(log).toHaveBeenCalledWith("[DM Worker] Failed to re-send follow prompt:", "nope");
  });

  it("delivers after a tap when follow status cannot be read (fail-open)", async () => {
    m.prisma.automation.findFirst.mockResolvedValue(campaign({ requireFollow: true }));
    m.meta.getUserFollowStatus.mockResolvedValue(null);
    await run(postbackJob({ payload: "followcheck:c1" }));
    expect(m.meta.sendDirectMessage).toHaveBeenCalledWith("plain_enc", "ig_1", "u1", "Hi sam: https://x.test/g");
  });

  it("a reveal tap does not check follow status", async () => {
    m.prisma.automation.findFirst.mockResolvedValue(campaign({ requireFollow: true }));
    await run(postbackJob({ payload: "reveal:c1" }));
    expect(m.meta.getUserFollowStatus).not.toHaveBeenCalled();
    expect(m.meta.sendDirectMessage).toHaveBeenCalled();
  });

  it("logs the tap as SENT with the variant, the typing indicator first", async () => {
    await run(postbackJob());
    expect(m.meta.sendTypingOn).toHaveBeenCalledWith("plain_enc", "ig_1", "u1");
    expect(m.prisma.dmLog.upsert).toHaveBeenCalledWith({
      where: { automationId_commentId: { automationId: "c1", commentId: "reveal:u1" } },
      create: {
        workspaceId: "ws_1",
        automationId: "c1",
        instagramAccountId: "row_1",
        commenterId: "u1",
        commenterName: "sam",
        commentText: "(button tap)",
        commentId: "reveal:u1",
        status: "SENT",
        dmSentAt: expect.any(Date),
        variant: 0,
      },
      update: { status: "SENT", dmSentAt: expect.any(Date), errorMessage: null, variant: 0 },
    });
    expect(m.prisma.dmLog.findUnique).not.toHaveBeenCalled(); // only a read fallback checks for an earlier reveal
  });

  it("a typing indicator that fails does not stop the reveal", async () => {
    m.meta.sendTypingOn.mockRejectedValue(new Error("typing"));
    await run(postbackJob());
    expect(m.meta.sendDirectMessage).toHaveBeenCalled();
  });

  it("writes the plan-limit skip for a tap", async () => {
    m.prisma.dmLog.findFirst.mockResolvedValue(null);
    m.reserveWorkspaceDMSend.mockResolvedValue({ allowed: false, limit: 50, periodStart: PERIOD });
    await run(postbackJob());
    expect(m.prisma.dmLog.upsert).toHaveBeenCalledWith({
      where: { automationId_commentId: { automationId: "c1", commentId: "reveal:u1" } },
      create: {
        workspaceId: "ws_1",
        automationId: "c1",
        instagramAccountId: "row_1",
        commenterId: "u1",
        commenterName: null,
        commentText: "(button tap)",
        commentId: "reveal:u1",
        status: "SKIPPED_PLAN_LIMIT",
        errorMessage: "Monthly DM limit reached (50)",
      },
      update: { status: "SKIPPED_PLAN_LIMIT" },
    });
    expect(m.meta.sendDirectMessage).not.toHaveBeenCalled();
  });

  it("still logs the tap and tags when the person's steps leave nothing to send", async () => {
    m.prisma.automation.findFirst.mockResolvedValue(campaign({ addTags: ["t"] }));
    m.prepareForContact.mockResolvedValue(null);
    await run(postbackJob());
    expect(m.meta.sendDirectMessage).not.toHaveBeenCalled();
    expect(m.contacts.tagContact).toHaveBeenCalledWith("row_1", "u1", ["t"], undefined, []);
    expect(m.prisma.dmLog.upsert.mock.calls[0][0].create.status).toBe("SENT");
  });

  it("asks for the lead in the chat instead of revealing", async () => {
    m.prisma.automation.findFirst.mockResolvedValue(campaign({ leadCaptureEnabled: true, leadCaptureType: "phone" }));
    await run(postbackJob());
    expect(m.meta.sendDirectMessage).toHaveBeenCalledWith("plain_enc", "ig_1", "u1", "Before I send it over, what's the best phone number for you?");
    expect(m.contacts.setAwaitingLead).toHaveBeenCalledWith("row_1", "u1", "c1");
    expect(m.meta.sendTypingOn).not.toHaveBeenCalled();
  });

  it("the link-button DM falls back to inline text on a template rejection, and keeps the button error otherwise", async () => {
    const links = [{ slug: "one", label: "Get", destinationUrl: "https://a" }];
    m.prisma.automation.findFirst.mockResolvedValue(campaign({ trackedLinks: links, dmMessage: "Take it" }));
    m.meta.sendDirectMessageWithLinkButton.mockRejectedValueOnce(new Error("template"));
    await run(postbackJob());
    expect(log).toHaveBeenCalledWith("[DM Worker] Button template rejected in postback, falling back to inline link:", "template");
    expect(m.meta.sendDirectMessage).toHaveBeenCalledWith("plain_enc", "ig_1", "u1", "Take it");

    m.meta.sendDirectMessageWithLinkButton.mockRejectedValueOnce(new Error("template"));
    m.meta.sendDirectMessage.mockRejectedValueOnce(new Error("text failed"));
    await expect(run(postbackJob())).rejects.toThrow("template");

    m.meta.sendDirectMessage.mockClear();
    m.meta.sendDirectMessageWithLinkButton.mockRejectedValueOnce(new Error("outside of allowed window"));
    await expect(run(postbackJob())).rejects.toThrow("outside of allowed window");
    expect(m.meta.sendDirectMessage).not.toHaveBeenCalled();
  });

  it("logs a read fallback that could not be delivered", async () => {
    m.meta.sendDirectMessage.mockRejectedValue(new Error("outside of allowed window"));
    await run(postbackJob({ fallback: true }));
    expect(log).toHaveBeenCalledWith("[DM Worker] Read fallback not delivered (messaging window closed):", "outside of allowed window");
  });

  it("writes the exact failure row for a tap", async () => {
    m.meta.sendDirectMessage.mockRejectedValue(new Error("boom"));
    await expect(run(postbackJob())).rejects.toThrow("boom");
    expect(m.prisma.dmLog.upsert).toHaveBeenCalledWith({
      where: { automationId_commentId: { automationId: "c1", commentId: "reveal:u1" } },
      create: {
        workspaceId: "ws_1",
        automationId: "c1",
        instagramAccountId: "row_1",
        commenterId: "u1",
        commenterName: "sam",
        commentText: "(button tap)",
        commentId: "reveal:u1",
        status: "FAILED",
        errorMessage: "boom",
      },
      update: { status: "FAILED", errorMessage: "boom" },
    });
  });

  it("logs files and cards that fail and carries on", async () => {
    m.prisma.automation.findFirst.mockResolvedValue(
      campaign({ dmAttachments: [{ type: "image", url: "https://f/a.png" }], dmCards: [{ title: "Card" }, { title: " " }] })
    );
    m.meta.sendAttachment.mockRejectedValue(new Error("file"));
    m.meta.sendCards.mockRejectedValue(new Error("cards"));
    await run(postbackJob());
    expect(log).toHaveBeenCalledWith("[DM Worker] File not sent in postback (image https://f/a.png):", "file");
    expect(log).toHaveBeenCalledWith("[DM Worker] Cards not sent in postback:", "cards");
    expect(m.meta.sendCards).toHaveBeenCalledWith("plain_enc", "ig_1", "u1", [{ title: "Card" }]);
  });
});

describe("postback: menu, ice breakers, files button", () => {
  it("menu and ice-breaker taps need a token and a non-blank answer, trimmed", async () => {
    m.prisma.instagramAccount.findUnique.mockResolvedValue({ accessToken: "enc", persistentMenu: [{ answer: "  " }], iceBreakers: [{ question: "q", answer: " Yes " }] });
    await run(postbackJob({ payload: "menu:0" }));
    await run(postbackJob({ payload: "icebreaker:3" }));
    expect(m.meta.sendDirectMessage).not.toHaveBeenCalled();
    await run(postbackJob({ payload: "icebreaker:0" }));
    expect(m.meta.sendDirectMessage).toHaveBeenCalledWith("plain_enc", "ig_1", "u1", "Yes");
    expect(m.prisma.instagramAccount.findUnique).toHaveBeenCalledWith({ where: { instagramId: "ig_1" }, select: { accessToken: true, iceBreakers: true } });
    expect(m.prisma.instagramAccount.findUnique).toHaveBeenCalledWith({ where: { instagramId: "ig_1" }, select: { accessToken: true, persistentMenu: true } });
  });

  it("logs a files tap that sent nothing as FAILED, then still asks the quick question and schedules the follow-up", async () => {
    m.prisma.automation.findFirst.mockResolvedValue(
      campaign({
        dmAttachments: [{ type: "file", url: "https://f/x.pdf" }],
        quickReplyQuestion: "More?",
        quickReplies: [{ title: "Yes", reply: "Ok" }],
        followUpEnabled: true,
        followUpMessage: "Did it help?",
        followUpDelayMinutes: -5,
      })
    );
    m.meta.sendAttachment.mockRejectedValue(new Error("bad"));
    await run(postbackJob({ payload: "files:c1" }));
    expect(m.prisma.dmLog.upsert).toHaveBeenCalledWith({
      where: { automationId_commentId: { automationId: "c1", commentId: "files:u1" } },
      create: {
        workspaceId: "ws_1",
        automationId: "c1",
        instagramAccountId: "row_1",
        commenterId: "u1",
        commenterName: "sam",
        commentText: "(files button tap)",
        commentId: "files:u1",
        status: "FAILED",
        dmSentAt: null,
        errorMessage: "No file could be sent",
      },
      update: { status: "FAILED", dmSentAt: undefined, errorMessage: "No file could be sent" },
    });
    expect(m.meta.sendQuickReplies).toHaveBeenCalledWith("plain_enc", "ig_1", "u1", "More?", [{ title: "Yes", payload: "qr:c1:0" }]);
    expect(m.queueAdd).toHaveBeenCalledWith(
      "process-followup",
      { instagramAccountId: "ig_1", userId: "u1", automationId: "c1", commenterName: "sam", step: 0, sentAfter: expect.any(String) },
      { delay: 0, jobId: "followup_c1_u1" }
    );
  });

  it("a files tap that sent only cards counts as sent", async () => {
    m.prisma.automation.findFirst.mockResolvedValue(campaign({ dmCards: [{ title: "Card" }] }));
    await run(postbackJob({ payload: "files:c1" }));
    expect(m.prisma.dmLog.upsert.mock.calls[0][0].update).toEqual({ status: "SENT", dmSentAt: expect.any(Date), errorMessage: null });
  });

  it("a files tap for another account's campaign, or with a bad token, does nothing", async () => {
    m.prisma.automation.findFirst.mockResolvedValueOnce(campaign({ instagramAccount: { ...account, instagramId: "x" } }));
    await run(postbackJob({ payload: "files:c1" }));
    m.prisma.automation.findFirst.mockResolvedValueOnce(campaign({ instagramAccount: { ...account, accessToken: "bad" } }));
    await run(postbackJob({ payload: "files:c1" }));
    expect(m.prisma.dmLog.upsert).not.toHaveBeenCalled();
  });
});

// ─── Follow-ups ──────────────────────────────────────────────────────────────

describe("follow-up", () => {
  const seq = (over: Record<string, unknown> = {}) =>
    campaign({
      followUpEnabled: true,
      followUpMessage: "Did it help, {username}?",
      followUpSteps: [{ delayMinutes: 10, message: "Step one" }, { delayMinutes: -1, message: "Step two" }],
      ...over,
    });

  beforeEach(() => m.prisma.automation.findFirst.mockResolvedValue(seq()));

  it("sends step 0 rendered for the person and schedules step 1 with its own id", async () => {
    const job = followUpJob();
    await run(job);
    expect(m.prisma.automation.findFirst).toHaveBeenCalledWith({ where: { id: "c1", isActive: true }, include: { instagramAccount: true } });
    expect(m.meta.sendDirectMessage).toHaveBeenCalledWith("plain_enc", "ig_1", "u1", "Did it help, sam?");
    expect(m.queueAdd).toHaveBeenCalledWith(
      "process-followup",
      { ...job.data, step: 1, sentAfter: expect.any(String) },
      { delay: 600_000, jobId: "followup_c1_u1_1" }
    );
  });

  it("a step's negative delay is sent at once; the last step schedules nothing", async () => {
    await run(followUpJob({ step: 1 }));
    expect(m.meta.sendDirectMessage).toHaveBeenCalledWith("plain_enc", "ig_1", "u1", "Step one");
    expect(m.queueAdd).toHaveBeenCalledWith("process-followup", expect.objectContaining({ step: 2 }), { delay: 0, jobId: "followup_c1_u1_2" });
    m.queueAdd.mockClear();
    await run(followUpJob({ step: 2 }));
    expect(m.meta.sendDirectMessage).toHaveBeenLastCalledWith("plain_enc", "ig_1", "u1", "Step two");
    expect(m.queueAdd).not.toHaveBeenCalled();
  });

  it("a job without a step is step 0, and a missing name renders as there", async () => {
    await run(followUpJob({ step: undefined, commenterName: undefined }));
    expect(m.meta.sendDirectMessage).toHaveBeenCalledWith("plain_enc", "ig_1", "u1", "Did it help, there?");
  });

  it("sends nothing past the last step, for a paused person, a switched-off sequence or another account", async () => {
    await run(followUpJob({ step: 5 }));
    m.contacts.isAutomationPaused.mockResolvedValueOnce(true);
    await run(followUpJob());
    m.prisma.automation.findFirst.mockResolvedValueOnce(seq({ followUpEnabled: false }));
    await run(followUpJob());
    m.prisma.automation.findFirst.mockResolvedValueOnce(seq({ followUpMessage: " " }));
    await run(followUpJob());
    m.prisma.automation.findFirst.mockResolvedValueOnce(seq({ instagramAccount: { ...account, instagramId: "x" } }));
    await run(followUpJob());
    m.prisma.automation.findFirst.mockResolvedValueOnce(seq({ instagramAccount: { ...account, accessToken: "bad" } }));
    await run(followUpJob());
    expect(m.meta.sendDirectMessage).not.toHaveBeenCalled();
  });

  it("keeps going after a reply when the campaign says so, and when no inbound was ever recorded", async () => {
    m.prisma.automation.findFirst.mockResolvedValue(seq({ followUpStopOnReply: false }));
    m.contacts.getLastInbound.mockResolvedValue(new Date());
    await run(followUpJob());
    expect(m.meta.sendDirectMessage).toHaveBeenCalledTimes(1);
    m.prisma.automation.findFirst.mockResolvedValue(seq());
    m.contacts.getLastInbound.mockResolvedValue(null);
    await run(followUpJob());
    expect(m.meta.sendDirectMessage).toHaveBeenCalledTimes(2);
    expect(m.contacts.getLastInbound).toHaveBeenCalledWith("ig_1", "u1");
  });

  it("logs a closed window", async () => {
    m.contacts.getLastInbound.mockResolvedValue(new Date(Date.now() - 30 * 3600_000));
    await run(followUpJob({ sentAfter: undefined }));
    expect(log).toHaveBeenCalledWith("[DM Worker] Follow-up skipped: the 24-hour window has closed");
  });

  it("a follow-up that fails is logged and ends the sequence without throwing", async () => {
    m.prisma.automation.findFirst.mockResolvedValue(seq({ followUpAttachments: [{ type: "image", url: "https://f/a.png" }] }));
    m.meta.sendDirectMessage.mockRejectedValue(new Error("closed"));
    await expect(run(followUpJob())).resolves.toBeUndefined();
    expect(log).toHaveBeenCalledWith("[DM Worker] Failed to send follow-up message:", "closed");
    expect(m.meta.sendAttachment).not.toHaveBeenCalled();
    expect(m.queueAdd).not.toHaveBeenCalled();
  });

  describe("send hours", () => {
    const NOW = new Date("2026-12-10T03:00:00Z");
    const daytime = { sendHoursStart: 9, sendHoursEnd: 21, sendHoursTz: "UTC" };
    beforeEach(() => {
      vi.useFakeTimers({ toFake: ["Date"] });
      vi.setSystemTime(NOW);
    });
    afterEach(() => vi.useRealTimers());

    it("outside the hours, waits for them: queued again with a delay and its own id, nothing sent", async () => {
      m.prisma.automation.findFirst.mockResolvedValue(seq(daytime));
      m.contacts.getLastInbound.mockResolvedValue(new Date(NOW.getTime() - 3600_000));
      const job = followUpJob();
      await run(job);
      expect(m.meta.sendDirectMessage).not.toHaveBeenCalled();
      expect(m.queueAdd).toHaveBeenCalledWith("process-followup", job.data, {
        delay: 6 * 3600_000,
        jobId: `followup_c1_u1_0_hours_${NOW.getTime()}`,
      });
    });

    it("drops it when the hours open only after the 24-hour window has closed", async () => {
      m.prisma.automation.findFirst.mockResolvedValue(seq(daytime));
      m.contacts.getLastInbound.mockResolvedValue(new Date(NOW.getTime() - 20 * 3600_000));
      await run(followUpJob({ sentAfter: undefined }));
      expect(m.meta.sendDirectMessage).not.toHaveBeenCalled();
      expect(m.queueAdd).not.toHaveBeenCalled();
      expect(log).toHaveBeenCalledWith("[DM Worker] Follow-up skipped: the send hours open after the 24-hour window closes");
    });

    it("inside the hours, sends as usual", async () => {
      vi.setSystemTime(new Date("2026-12-10T10:00:00Z"));
      m.prisma.automation.findFirst.mockResolvedValue(seq(daytime));
      m.contacts.getLastInbound.mockResolvedValue(new Date("2026-12-10T09:00:00Z"));
      await run(followUpJob({ sentAfter: undefined }));
      expect(m.meta.sendDirectMessage).toHaveBeenCalledWith("plain_enc", "ig_1", "u1", "Did it help, sam?");
    });
  });
});

// ─── Inbound messages ────────────────────────────────────────────────────────

describe("message: the inbound event", () => {
  it("records a DM with its text, an ad's id, a ref as the partner, and quick-reply taps", async () => {
    m.prisma.automation.findMany.mockResolvedValue([]);
    await run(messageJob({ kind: "ad", ref: "collab", adId: "ad_9", messageText: "x".repeat(2100) }));
    expect(m.recordEvent).toHaveBeenCalledWith({
      workspaceId: "ws_1",
      type: "message.received",
      key: "msg:mid_1",
      occurredAt: new Date("2026-12-10T10:00:00Z"),
      actor: "person",
      origin: "meta.webhook",
      instagramAccountId: "row_1",
      igsid: "u1",
      mediaKind: null,
      partner: "collab",
      data: { kind: "ad", message_id: "mid_1", text: "x".repeat(2000), ad_id: "ad_9" },
    });
  });

  it("marks story replies and mentions, leaves out empty text, and names no partner for a plain DM", async () => {
    m.prisma.automation.findMany.mockResolvedValue([]);
    await run(messageJob({ kind: "story_mention", messageText: "" }));
    expect(m.recordEvent.mock.calls[0][0]).toMatchObject({ mediaKind: "story", partner: null, data: { kind: "story_mention", message_id: "mid_1" } });
    expect(m.recordEvent.mock.calls[0][0].data).not.toHaveProperty("text");
    await run(messageJob({ quickReplyPayload: "other" }));
    expect(m.recordEvent.mock.calls[1][0]).toMatchObject({ mediaKind: null, partner: null, data: { kind: "dm", quick_reply: true } });
  });

  it("records nothing for an unknown account", async () => {
    m.prisma.instagramAccount.findUnique.mockResolvedValue(null);
    m.prisma.automation.findMany.mockResolvedValue([]);
    await run(messageJob());
    expect(m.recordEvent).not.toHaveBeenCalled();
  });
});

describe("message: routing", () => {
  it("an unknown quick-reply option answers nothing and matches nothing", async () => {
    m.prisma.automation.findFirst.mockResolvedValue(campaign({ quickReplies: [{ title: "A", reply: "" }] }));
    await run(messageJob({ quickReplyPayload: "qr:c1:0" }));
    await run(messageJob({ quickReplyPayload: "qr:c1:4" }));
    m.prisma.automation.findFirst.mockResolvedValue(campaign({ quickReplies: [{ title: "A", reply: "R" }], instagramAccount: { ...account, instagramId: "x" } }));
    await run(messageJob({ quickReplyPayload: "qr:c1:0" }));
    expect(m.prisma.automation.findFirst).toHaveBeenCalledWith({ where: { id: "c1", isActive: true }, include: { instagramAccount: true } });
    expect(m.meta.sendDirectMessage).not.toHaveBeenCalled();
    expect(m.prisma.automation.findMany).not.toHaveBeenCalled();
  });

  it("a chained campaign that does not exist still answers the tap", async () => {
    m.prisma.automation.findFirst.mockResolvedValueOnce(campaign({ quickReplies: [{ title: "A", reply: "R", campaignId: "gone" }] })).mockResolvedValueOnce(null);
    await run(messageJob({ quickReplyPayload: "qr:c1:0" }));
    expect(m.meta.sendDirectMessage).toHaveBeenCalledTimes(1);
    expect(m.prisma.automation.findFirst.mock.calls[1][0]).toEqual({
      where: { id: "gone", isActive: true, instagramAccountId: "row_1" },
      include: {
        instagramAccount: true,
        workspace: true,
        trackedLinks: { select: { slug: true, label: true, destinationUrl: true }, orderBy: { createdAt: "asc" } },
      },
    });
  });

  it("a lead answer is only taken from a plain DM inside the window", async () => {
    m.contacts.getAwaitingLead.mockResolvedValue({ automationId: "c1", attempts: 0, since: new Date(Date.now() - 30 * 3600_000) });
    m.prisma.automation.findMany.mockResolvedValue([]);
    await run(messageJob({ messageText: "me@x.com" }));
    expect(m.prisma.lead.upsert).not.toHaveBeenCalled();
    expect(m.prisma.automation.findMany).toHaveBeenCalled();
    m.contacts.getAwaitingLead.mockClear();
    await run(messageJob({ kind: "story_reply", messageText: "me@x.com" }));
    expect(m.contacts.getAwaitingLead).not.toHaveBeenCalled();
  });

  it("an ad with no campaign and no words goes no further", async () => {
    m.prisma.automation.findMany.mockResolvedValue([]);
    await run(messageJob({ kind: "ad", messageText: "" }));
    expect(m.prisma.automation.findMany).toHaveBeenCalledTimes(1);
    expect(m.prisma.automation.findMany.mock.calls[0][0].where.OR).toEqual([{ adTriggerEnabled: true, adIds: { isEmpty: true } }]);
  });

  it("an ad's ref and id both widen the match", async () => {
    m.prisma.automation.findMany.mockResolvedValue([]);
    await run(messageJob({ kind: "ad", ref: "r1", adId: "a1", messageText: "" }));
    expect(m.prisma.automation.findMany.mock.calls[0][0]).toEqual({
      where: {
        OR: [{ refKey: "r1" }, { adTriggerEnabled: true, adIds: { isEmpty: true } }, { adTriggerEnabled: true, adIds: { has: "a1" } }],
        isActive: true,
        instagramAccount: { instagramId: "ig_1" },
      },
      include: {
        instagramAccount: true,
        workspace: true,
        trackedLinks: { select: { slug: true, label: true, destinationUrl: true }, orderBy: { createdAt: "asc" } },
      },
      orderBy: { createdAt: "asc" },
    });
  });

  it("a referral without a ref looks for an empty ref", async () => {
    m.prisma.automation.findMany.mockResolvedValue([]);
    await run(messageJob({ kind: "referral" }));
    expect(m.prisma.automation.findMany.mock.calls[0][0].where.refKey).toBe("");
  });
});

describe("message: the delivery log", () => {
  it.each([
    [{ kind: "referral", ref: "fridge" }, "(opened ig.me link, ref fridge)"],
    [{ kind: "ad", adId: "a9", messageText: "GUIDE" }, "(from ad a9) GUIDE"],
    [{ kind: "ad", messageText: "" }, "(from ad )"],
    [{ kind: "story_mention", messageText: "" }, "(mentioned you in their story)"],
    [{ kind: "story_reply", messageText: "GUIDE" }, "(story reply) GUIDE"],
    [{ messageText: "GUIDE now" }, "GUIDE now"],
  ])("describes %o as %s", async (data, text) => {
    await run(messageJob(data));
    expect(m.prisma.dmLog.upsert.mock.calls[0][0].create.commentText).toBe(text);
  });

  it("writes the exact SENT row and tags", async () => {
    m.prisma.automation.findMany.mockResolvedValue([campaign({ removeTags: ["cold"] })]);
    await run(messageJob());
    expect(m.prisma.dmLog.upsert).toHaveBeenCalledWith({
      where: { automationId_commentId: { automationId: "c1", commentId: "dm:mid_1" } },
      create: {
        workspaceId: "ws_1",
        automationId: "c1",
        instagramAccountId: "row_1",
        commenterId: "u1",
        commentText: "GUIDE please",
        commentId: "dm:mid_1",
        matchedKeyword: "GUIDE",
        commenterName: "sam",
        status: "SENT",
        dmSentAt: expect.any(Date),
        variant: 0,
      },
      update: { status: "SENT", dmSentAt: expect.any(Date), errorMessage: null, variant: 0 },
    });
    expect(m.contacts.tagContact).toHaveBeenCalledWith("row_1", "u1", [], undefined, ["cold"]);
  });

  it("writes the exact FAILED row with the attempt", async () => {
    m.meta.sendDirectMessage.mockRejectedValue(new Error("down"));
    await expect(run(messageJob())).rejects.toThrow("down");
    expect(m.prisma.dmLog.upsert.mock.calls[0][0]).toMatchObject({
      create: { status: "FAILED", attempts: 3, errorMessage: "down", commenterName: "sam" },
      update: { status: "FAILED", attempts: 3, errorMessage: "down" },
    });
  });

  it("writes the plan-limit skip on create and update alike", async () => {
    m.reserveWorkspaceDMSend.mockResolvedValue({ allowed: false, limit: 7, periodStart: PERIOD });
    await run(messageJob());
    expect(m.prisma.dmLog.upsert.mock.calls[0][0]).toMatchObject({
      create: { status: "SKIPPED_PLAN_LIMIT", errorMessage: "Monthly DM limit reached (7)" },
      update: { status: "SKIPPED_PLAN_LIMIT", errorMessage: "Monthly DM limit reached (7)" },
    });
    expect(m.prisma.dmLog.upsert.mock.calls[0][0].create).not.toHaveProperty("commenterName");
  });

  it("does not answer a message already skipped for the plan limit", async () => {
    m.prisma.dmLog.findUnique.mockResolvedValue({ status: "SKIPPED_PLAN_LIMIT" });
    await run(messageJob());
    expect(m.reserveWorkspaceDMSend).not.toHaveBeenCalled();
  });

  it("logs a missing or unreadable token as FAILED", async () => {
    m.prisma.automation.findMany.mockResolvedValue([campaign({ instagramAccount: { ...account, accessToken: null } })]);
    await run(messageJob());
    m.prisma.automation.findMany.mockResolvedValue([campaign({ instagramAccount: { ...account, accessToken: "bad" } })]);
    await run(messageJob());
    expect(m.prisma.dmLog.upsert.mock.calls.map((c) => c[0].update)).toEqual([
      { status: "FAILED", errorMessage: "No Instagram access token available" },
      { status: "FAILED", errorMessage: "Failed to decrypt Instagram access token" },
    ]);
    expect(m.prisma.dmLog.upsert.mock.calls[0][0].create).toMatchObject({ commentText: "GUIDE please", status: "FAILED" });
  });

  it("a match whose steps leave nothing to send still counts as answered", async () => {
    m.prepareForContact.mockResolvedValue(null);
    m.prisma.instagramAccount.findUnique.mockResolvedValue({ id: "row_1", workspaceId: "ws_1", accessToken: "enc", smartDmAnswersEnabled: true, defaultReplyMessage: "Back soon", welcomeMessageEnabled: true, welcomeMessage: "Hi" });
    await run(messageJob());
    expect(m.decideDm).not.toHaveBeenCalled();
    expect(m.meta.sendDirectMessage).not.toHaveBeenCalled();
  });

  it("uses the DM wording of the follow prompt, and the name from an earlier interaction", async () => {
    m.prisma.automation.findMany.mockResolvedValue([campaign({ requireFollow: true })]);
    m.meta.getUserFollowStatus.mockResolvedValue(false);
    await run(messageJob());
    expect(m.prisma.dmLog.findFirst).toHaveBeenCalledWith({ where: { automationId: "c1", commenterId: "u1" }, select: { commenterName: true } });
    expect(m.meta.sendDirectMessageWithButton).toHaveBeenCalledWith(
      "plain_enc",
      "ig_1",
      "u1",
      "Almost there! Follow me and tap the button below to grab your link 💛",
      "I'm following ✅",
      "followcheck:c1"
    );
  });

  it("checks the plan after the follow status, and spends it on a prompt too", async () => {
    m.prisma.automation.findMany.mockResolvedValue([campaign({ requireFollow: true })]);
    m.meta.getUserFollowStatus.mockResolvedValue(false);
    await run(messageJob());
    expect(m.meta.getUserFollowStatus.mock.invocationCallOrder[0]).toBeLessThan(m.reserveWorkspaceDMSend.mock.invocationCallOrder[0]);
    expect(m.prisma.dmLog.upsert.mock.calls[0][0].create.status).toBe("SENT");
  });
});

describe("message: when no campaign answers", () => {
  const smartAccount = {
    id: "row_1",
    workspaceId: "ws_1",
    accessToken: "enc",
    name: " ",
    username: "brand",
    brandVoice: "calm",
    escalationReply: "weird",
    smartDmAnswersEnabled: true,
    outgoingWebhookUrl: "https://hooks.test/x",
    welcomeMessageEnabled: true,
    welcomeMessage: "Welcome!",
    defaultReplyMessage: "Back soon",
  };

  beforeEach(() => {
    m.prisma.automation.findMany.mockResolvedValue([]);
    m.prisma.instagramAccount.findUnique.mockResolvedValue(smartAccount);
  });

  it("asks the model with the account's own name and record, logs the decision, sends and records the answer", async () => {
    m.loadRecord.mockResolvedValue({
      personId: "p1",
      username: "sam",
      events: [
        { type: "message.sent", data: { text: "earlier" } },
        { type: "message.received", data: { text: "hi" } },
        { type: "message.sent", data: {} },
      ],
    });
    m.decideDm.mockResolvedValue({ category: "question", reply: "Yes, it is free.", learnedFrom: "doc", evidence: { tools: [] } });
    await run(messageJob({ messageText: "is it free?" }));
    expect(m.decideDm).toHaveBeenCalledWith({
      text: "is it free?",
      brand: "@brand",
      brandVoice: "calm",
      knowledge: "k",
      recent: ["Hi before"],
      context: { used: { events: ["e1"], memory: [] }, dropped: 0, recalled: ["mem_1", "mem_2"] },
      post: null,
      onUsage: expect.any(Function),
      style: "partial",
    });
    expect(m.prisma.operationalEvent.create).toHaveBeenCalledWith({
      data: {
        workspaceId: "ws_1",
        source: "WORKER",
        level: "INFO",
        message: "DM question: answered",
        payload: {
          instagramAccountId: "ig_1",
          userId: "u1",
          message: "is it free?",
          decision: expect.objectContaining({ category: "question" }),
          context: { used: { events: ["e1"], memory: [] }, dropped: 0 },
        },
      },
    });
    expect(m.meta.sendDirectMessage).toHaveBeenCalledWith("plain_enc", "ig_1", "u1", "Yes, it is free.");
    expect(m.recordEvent).toHaveBeenCalledWith({
      workspaceId: "ws_1",
      type: "message.sent",
      key: "msg:mid_1:answer",
      occurredAt: expect.any(Date),
      actor: "agent:slipnote-dm",
      origin: "worker",
      instagramAccountId: "row_1",
      igsid: "u1",
      personId: "p1",
      parentKey: "msg:mid_1",
      standalone: true,
      data: {
        text: "Yes, it is free.",
        by: "model",
        category: "question",
        learned_from: "doc",
        evidence: { tools: [] },
        built_on: { why: null, events: ["e1"], memory: [] },
        actor_chain: expect.any(Array),
        principal: expect.anything(),
        producer: { provider: "slipnote", model: null, promptVersion: expect.any(String) },
      },
    });
    // Answered: no welcome, no default reply.
    expect(m.meta.sendDirectMessage).toHaveBeenCalledTimes(1);
  });

  it("keeps a valid escalation style", async () => {
    m.prisma.instagramAccount.findUnique.mockResolvedValue({ ...smartAccount, escalationReply: "hold", name: "Brand Co" });
    await run(messageJob({ messageText: "hm" }));
    expect(m.decideDm).toHaveBeenCalledWith(expect.objectContaining({ style: "hold", brand: "Brand Co" }));
  });

  it("stays silent on spam", async () => {
    m.decideDm.mockResolvedValue({ category: "spam", reply: null });
    m.contacts.recordInbound.mockResolvedValue({ firstContact: true });
    await run(messageJob({ messageText: "buy followers" }));
    expect(m.meta.sendDirectMessage).not.toHaveBeenCalled();
  });

  it("writes what the person said about themselves as notes, through the write door", async () => {
    m.decideDm.mockResolvedValue({
      category: "question",
      reply: null,
      facts: [{ kind: "fact", statement: "Runs a bakery", quote: "my bakery" }],
      evidence: { tools: [{ tool: "web", status: "ok" }, { tool: "x", status: "error" }] },
    });
    m.writeMemory.mockRejectedValue(new Error("fenced"));
    await run(messageJob({ messageText: "my bakery needs this" }));
    expect(m.prisma.journeyEvent.findUnique).toHaveBeenCalledWith({ where: { workspaceId_key: { workspaceId: "ws_1", key: "msg:mid_1" } }, select: { id: true } });
    expect(m.writeMemory).toHaveBeenCalledWith({
      workspaceId: "ws_1",
      instagramAccountId: "row_1",
      personId: "p1",
      kind: "fact",
      statement: "Runs a bakery",
      quote: "my bakery",
      sourceText: "my bakery needs this",
      actorChain: expect.any(Array),
      principal: { kind: "person", ref: "p1" },
      producer: { provider: "slipnote", model: null, promptVersion: expect.any(String) },
      chainOfRead: [
        { kind: "customer-message", ref: "msg:mid_1" },
        { kind: "outside-web", ref: "tool:web" },
      ],
      evidenceRefs: ["ev_1"],
    });
    expect(log).toHaveBeenCalledWith("[memory] not written:", "fenced");
  });

  it("closes what the message settled, and keeps why the answer says what it says", async () => {
    m.decideDm.mockResolvedValue({ category: "chat", reply: "Glad it works.", facts: [], settled: [2, 9], why: "They asked last week whether it would work." });
    await run(messageJob({ messageText: "it works now" }));
    expect(m.settleMemory).toHaveBeenCalledWith(expect.objectContaining({ personId: "p1", instagramAccountId: "row_1", ids: ["mem_2"], by: null }));
    expect(m.recordEvent).toHaveBeenCalledWith(expect.objectContaining({ type: "message.sent", data: expect.objectContaining({ built_on: { why: "They asked last week whether it would work.", events: ["e1"], memory: [] } }) }));
  });

  it("hands what a person must handle to the owner, and sends nothing else in its place", async () => {
    m.decideDm.mockResolvedValue({
      category: "question",
      reply: "Let me ask.",
      escalate: { reason: "refund", ownerQuestion: "Refund?", draft: "Sure" },
    });
    m.meta.sendDirectMessage.mockRejectedValue(new Error("closed"));
    m.openEscalation.mockRejectedValue(new Error("esc"));
    m.contacts.recordInbound.mockResolvedValue({ firstContact: true });
    await run(messageJob({ messageText: "I want a refund" }));
    expect(log).toHaveBeenCalledWith("[DM Worker] DM answer not sent:", "closed");
    expect(m.prisma.operationalEvent.create.mock.calls[0][0].data).toMatchObject({ level: "WARNING", message: "DM question: answered, owner asked (refund)" });
    expect(m.openEscalation).toHaveBeenCalledWith({
      workspaceId: "ws_1",
      account: { id: "row_1", username: "brand", name: " ", outgoingWebhookUrl: "https://hooks.test/x" },
      igsid: "u1",
      username: "sam",
      personId: "p1",
      eventKey: "msg:mid_1",
      message: "I want a refund",
      reason: "refund",
      ownerQuestion: "Refund?",
      draft: "Sure",
      sentMeanwhile: null,
      context: { events: ["e1"], memory: [] },
      receivedAt: expect.any(Date),
    });
    expect(log).toHaveBeenCalledWith("[DM Worker] Escalation not opened:", "esc");
    expect(m.meta.sendDirectMessage).toHaveBeenCalledTimes(1); // no welcome
  });

  it("sends the campaign they asked for into the chat after the answer, once, with its own log row", async () => {
    m.decideDm.mockResolvedValue({ category: "question", reply: "Yes, here it is.", offerId: "camp_1" });
    m.prisma.automation.findFirst.mockResolvedValue(campaign({ id: "camp_1", dmMessage: "Your guide", trackedLinks: [] }));
    await run(messageJob({ messageText: "is there one for this?" }));
    expect(m.meta.sendDirectMessage.mock.calls.map((c: unknown[]) => c[3])).toEqual(["Yes, here it is.", "Your guide"]);
    expect(m.prisma.dmLog.upsert).toHaveBeenCalledWith(expect.objectContaining({ create: expect.objectContaining({ automationId: "camp_1", status: "SENT" }) }));

    // A hand-over that fails is logged; the job does not run again and answer twice.
    m.meta.sendDirectMessage.mockReset().mockResolvedValueOnce({}).mockRejectedValueOnce(new Error("refused"));
    await run(messageJob({ messageText: "is there one for this?" }));
    expect(log).toHaveBeenCalledWith("[DM Worker] Resource not handed over in the chat:", "refused");
  });

  it("relays feedback to the owner's webhook", async () => {
    m.decideDm.mockResolvedValue({ category: "feedback", reply: "Thank you!" });
    await run(messageJob({ messageText: "loved it" }));
    expect(m.emitEvent).toHaveBeenCalledWith(
      "https://hooks.test/x",
      {
        event: "dm_feedback",
        account: "brand",
        campaignId: "",
        campaignName: "",
        contactId: "u1",
        username: "sam",
        data: { message: "loved it", reply: "Thank you!" },
      },
      "ws_1"
    );
  });

  it("a decision that throws, or a record that cannot be read, falls through to the welcome", async () => {
    m.decideDm.mockRejectedValue(new Error("model down"));
    m.loadRecord.mockRejectedValue(new Error("record down"));
    m.contacts.recordInbound.mockResolvedValue({ firstContact: true });
    await run(messageJob({ messageText: "hello" }));
    expect(log).toHaveBeenCalledWith("[DM Worker] Person record not read:", "record down");
    expect(log).toHaveBeenCalledWith("[DM Worker] DM decision failed:", "model down");
    expect(m.decideDm).toHaveBeenCalledWith(expect.objectContaining({ context: null, recent: [] }));
    expect(m.prisma.operationalEvent.create.mock.calls[0][0].data).toMatchObject({ level: "INFO", message: "DM undecided: no reply", payload: { decision: null, context: null } });
    expect(m.meta.sendDirectMessage).toHaveBeenCalledWith("plain_enc", "ig_1", "u1", "Welcome!");
  });

  it("an answer that could not be sent falls through to the default reply, and its key has no message id when none came", async () => {
    m.decideDm.mockResolvedValue({ category: "question", reply: "Yes" });
    m.meta.sendDirectMessage.mockRejectedValueOnce(new Error("x"));
    await run(messageJob({ messageText: "q", messageId: "" }));
    expect(m.prisma.journeyEvent.findUnique).not.toHaveBeenCalled();
    expect(m.meta.sendDirectMessage).toHaveBeenLastCalledWith("plain_enc", "ig_1", "u1", "Back soon");
    expect(m.prisma.contact.update).toHaveBeenCalledWith({
      where: { instagramAccountId_igsid: { instagramAccountId: "row_1", igsid: "u1" } },
      data: { lastDefaultReplyAt: expect.any(Date) },
    });
  });

  it("smart answers need the account switch and the plan", async () => {
    m.prisma.instagramAccount.findUnique.mockResolvedValue({ ...smartAccount, smartDmAnswersEnabled: false });
    await run(messageJob({ messageText: "q" }));
    m.prisma.instagramAccount.findUnique.mockResolvedValue(smartAccount);
    m.workspaceHas.mockResolvedValue(false);
    await run(messageJob({ messageText: "q" }));
    expect(m.workspaceHas).toHaveBeenCalledWith("ws_1", "smart_replies");
    expect(m.decideDm).not.toHaveBeenCalled();
  });

  it("a story reply gets a smart answer but never a welcome or a default reply", async () => {
    m.contacts.recordInbound.mockResolvedValue({ firstContact: true });
    await run(messageJob({ kind: "story_reply", messageText: "wow" }));
    expect(m.decideDm).toHaveBeenCalled();
    expect(m.meta.sendDirectMessage).not.toHaveBeenCalled();
  });

  it("a mention, a ref link or an unanswered quick reply gets nothing", async () => {
    await run(messageJob({ kind: "story_mention", messageText: "" }));
    await run(messageJob({ kind: "referral", ref: "x" }));
    await run(messageJob({ quickReplyPayload: "other" }));
    expect(m.decideDm).not.toHaveBeenCalled();
    expect(m.meta.sendDirectMessage).not.toHaveBeenCalled();
  });

  it("the welcome and the default reply each need their text; a failed one is logged", async () => {
    m.prisma.instagramAccount.findUnique.mockResolvedValue({ ...smartAccount, smartDmAnswersEnabled: false, welcomeMessage: "  ", defaultReplyMessage: null });
    m.contacts.recordInbound.mockResolvedValueOnce({ firstContact: true });
    await run(messageJob());
    await run(messageJob());
    expect(m.meta.sendDirectMessage).not.toHaveBeenCalled();

    m.prisma.instagramAccount.findUnique.mockResolvedValue({ ...smartAccount, smartDmAnswersEnabled: false });
    m.meta.sendDirectMessage.mockRejectedValue(new Error("nope"));
    m.contacts.recordInbound.mockResolvedValueOnce({ firstContact: true });
    await run(messageJob());
    expect(log).toHaveBeenCalledWith("[DM Worker] Welcome message not sent:", "nope");
    await run(messageJob());
    expect(log).toHaveBeenCalledWith("[DM Worker] Default reply not sent:", "nope");
    expect(m.prisma.contact.update).not.toHaveBeenCalled();
  });

  it("sends the default reply again after a day", async () => {
    m.prisma.instagramAccount.findUnique.mockResolvedValue({ ...smartAccount, smartDmAnswersEnabled: false });
    m.prisma.contact.findUnique.mockResolvedValue({ lastDefaultReplyAt: new Date(Date.now() - 25 * 3600_000) });
    await run(messageJob());
    expect(m.meta.sendDirectMessage).toHaveBeenCalledWith("plain_enc", "ig_1", "u1", "Back soon");
  });
});

describe("message: lead answers", () => {
  const leadCampaign = (over: Record<string, unknown> = {}) =>
    campaign({
      name: "Guide",
      leadCaptureEnabled: true,
      addTags: ["lead"],
      trackedLinks: [{ slug: "s1", label: "Open", destinationUrl: "https://x" }],
      linkButtonLabel: "Get it",
      dmMessage: "Your guide {link}",
      ...over,
    });

  beforeEach(() => {
    m.contacts.getAwaitingLead.mockResolvedValue({ automationId: "c1", attempts: 0, since: new Date() });
    m.prisma.automation.findFirst.mockResolvedValue(leadCampaign());
  });

  it("stores the lead, tags it, pushes it, records it once, then sends the link and emails it", async () => {
    await run(messageJob({ messageText: "it's ME@x.com" }));
    expect(m.prisma.automation.findFirst).toHaveBeenCalledWith({
      where: { id: "c1", isActive: true },
      include: {
        instagramAccount: true,
        workspace: true,
        trackedLinks: { select: { slug: true, label: true, destinationUrl: true }, orderBy: { createdAt: "asc" } },
      },
    });
    expect(m.contacts.setAwaitingLead).toHaveBeenCalledWith("row_1", "u1", null);
    expect(m.prisma.lead.upsert).toHaveBeenCalledWith({
      where: { instagramAccountId_igsid_kind_value: { instagramAccountId: "row_1", igsid: "u1", kind: "email", value: "me@x.com" } },
      create: { workspaceId: "ws_1", instagramAccountId: "row_1", automationId: "c1", igsid: "u1", username: "sam", kind: "email", value: "me@x.com" },
      update: {},
    });
    expect(m.contacts.tagContact).toHaveBeenCalledWith("row_1", "u1", ["lead"], { email: "me@x.com" });
    expect(m.pushLead).toHaveBeenCalledWith({
      workspaceId: "ws_1",
      instagramAccountRowId: "row_1",
      instagramUserId: "ig_1",
      igsid: "u1",
      username: "sam",
      kind: "email",
      value: "me@x.com",
      campaignName: "Guide",
    });
    expect(m.settleSpine.mock.invocationCallOrder[0]).toBeLessThan(
      m.recordEvent.mock.invocationCallOrder[m.recordEvent.mock.calls.findIndex((c) => c[0].type === "lead.captured")]
    );
    expect(m.recordEvent).toHaveBeenCalledWith({
      workspaceId: "ws_1",
      type: "lead.captured",
      key: "lead:lead_1",
      occurredAt: expect.any(Date),
      actor: "person",
      origin: "worker",
      instagramAccountId: "row_1",
      automationId: "c1",
      igsid: "u1",
      username: "sam",
      email: "me@x.com",
      data: { kind: "email", value: "me@x.com", lead_id: "lead_1" },
    });
    expect(m.issueSlip).toHaveBeenCalledWith(expect.objectContaining({ id: "c1" }), "u1");
    expect(m.meta.sendDirectMessageWithLinkButton).toHaveBeenCalledWith("plain_enc", "ig_1", "u1", "Your guide", [
      { title: "Get it", url: expect.stringMatching(/\/r\/s1/) },
    ]);
    expect(m.sendLeadEmail).toHaveBeenCalledWith({
      to: "me@x.com",
      fromName: "@brand",
      logoUrl: null,
      color: null,
      heading: "Here's what you asked for",
      body: "Your guide",
      links: [{ label: "Get it", url: expect.stringMatching(/\/r\/s1/) }],
      accountUsername: "brand",
    });
    expect(m.prisma.lead.update).toHaveBeenCalledWith({ where: { id: "lead_1" }, data: { emailSentAt: expect.any(Date) } });
  });

  it("a tag that fails does not stop the lead", async () => {
    m.contacts.tagContact.mockRejectedValue(new Error("tag"));
    await run(messageJob({ messageText: "me@x.com" }));
    expect(m.pushLead).toHaveBeenCalled();
  });

  it("an email that fails is an operational warning, never a failed job", async () => {
    m.sendLeadEmail.mockRejectedValue(new Error("smtp"));
    await expect(run(messageJob({ messageText: "me@x.com" }))).resolves.toBeUndefined();
    expect(m.prisma.operationalEvent.create).toHaveBeenCalledWith({
      data: { workspaceId: "ws_1", source: "WORKER", level: "WARNING", message: "Lead email not sent: smtp" },
    });
    expect(m.prisma.lead.update).not.toHaveBeenCalled();
  });

  it("a phone lead is recorded as a phone and never emailed", async () => {
    m.prisma.automation.findFirst.mockResolvedValue(leadCampaign({ leadCaptureType: "phone" }));
    await run(messageJob({ messageText: "+44 7700 900123" }));
    const event = m.recordEvent.mock.calls.find((c) => c[0].type === "lead.captured")![0];
    expect(event).toHaveProperty("phone");
    expect(event).not.toHaveProperty("email");
    expect(m.sendLeadEmail).not.toHaveBeenCalled();
  });

  it("no email when the campaign has no links, and a body fallback when the message is only a link", async () => {
    m.prisma.automation.findFirst.mockResolvedValue(leadCampaign({ trackedLinks: [] }));
    await run(messageJob({ messageText: "me@x.com" }));
    expect(m.sendLeadEmail).not.toHaveBeenCalled();
    m.prisma.automation.findFirst.mockResolvedValue(leadCampaign({ dmMessage: "{link}", instagramAccount: { ...account, leadEmailFromName: "Shop" } }));
    await run(messageJob({ messageText: "me@x.com" }));
    expect(m.sendLeadEmail).toHaveBeenCalledWith(expect.objectContaining({ fromName: "Shop", body: "Thanks for reaching out on Instagram. Here is your link." }));
  });

  it("asks again with the kind's retry line", async () => {
    await run(messageJob({ messageText: "nah" }));
    expect(m.meta.sendDirectMessage).toHaveBeenCalledWith(
      "plain_enc",
      "ig_1",
      "u1",
      "Hmm, that doesn't look like an email address. Could you type it again? Like name@example.com"
    );
    expect(m.contacts.setAwaitingLead).toHaveBeenCalledWith("row_1", "u1", "c1", 1);
  });

  it("a campaign that went inactive or lost its token ends the wait silently", async () => {
    m.prisma.automation.findFirst.mockResolvedValue(null);
    await run(messageJob({ messageText: "me@x.com" }));
    expect(m.contacts.setAwaitingLead).not.toHaveBeenCalled();
    expect(m.prisma.automation.findMany).not.toHaveBeenCalled();
  });
});
