import { describe, it, expect, vi, beforeEach } from "vitest";

const {
  mockPrisma,
  mockSendPrivateReply,
  mockSendPrivateReplyWithLinkButton,
  mockSendPrivateReplyWithButton,
  mockGetUserFollowStatus,
  mockSendDirectMessageWithButton,
  mockSendDirectMessage,
  mockSendDirectMessageWithLinkButton,
  mockDecryptToken,
  mockMatchKeywords,
  mockReserveDMSlot,
  mockQueueAdd,
  mockReserveWorkspaceDMSend,
  mockReleaseWorkspaceDMReservation,
  mockIsAutomationPaused,
  mockDecideSmartReply,
  mockRecordInbound,
  mockGetLastInbound,
  mockGetAwaitingLead,
  mockSetAwaitingLead,
  mockSendLeadEmail,
  mockSendQuickReplies,
  mockSendAttachment,
  mockSendCards,
  mockTagContact,
  mockSendCommentReply,
} = vi.hoisted(() => ({
  mockSendCommentReply: vi.fn(async (..._args: unknown[]) => ({ id: "r1" })),
  mockPrisma: {
    automation: {
      findMany: vi.fn(),
      findFirst: vi.fn(),
    },
    lead: {
      upsert: vi.fn(async () => ({ id: "lead_1" })),
      update: vi.fn(async () => ({})),
    },
    dmLog: {
      findUnique: vi.fn(),
      findFirst: vi.fn(),
      upsert: vi.fn(),
      update: vi.fn(),
      create: vi.fn(),
      count: vi.fn(async () => 0),
      findMany: vi.fn(async () => [] as { publicReplyText: string }[]),
    },
    instagramAccount: {
      findUnique: vi.fn(),
    },
    contact: {
      findUnique: vi.fn(async (): Promise<{ lastDefaultReplyAt: Date | null } | null> => null),
      update: vi.fn(async () => ({})),
    },
    operationalEvent: {
      create: vi.fn(),
      findFirst: vi.fn(),
    },
    smartReply: {
      findMany: vi.fn(async (): Promise<unknown[]> => []),
      count: vi.fn(async () => 0),
      upsert: vi.fn(async () => ({})),
      update: vi.fn(async () => ({})),
      updateMany: vi.fn(async () => ({ count: 0 })),
    },
  },
  mockSendPrivateReply: vi.fn(),
  mockSendPrivateReplyWithLinkButton: vi.fn(),
  mockSendPrivateReplyWithButton: vi.fn(),
  mockGetUserFollowStatus: vi.fn(),
  mockSendDirectMessageWithButton: vi.fn(),
  mockSendDirectMessage: vi.fn(),
  mockSendDirectMessageWithLinkButton: vi.fn(),
  mockDecryptToken: vi.fn(),
  mockMatchKeywords: vi.fn(),
  mockReserveDMSlot: vi.fn(),
  mockQueueAdd: vi.fn(),
  mockReserveWorkspaceDMSend: vi.fn(),
  mockReleaseWorkspaceDMReservation: vi.fn(),
  mockIsAutomationPaused: vi.fn(async () => false),
  mockDecideSmartReply: vi.fn(),
  mockRecordInbound: vi.fn(async () => ({ firstContact: false })),
  mockGetLastInbound: vi.fn(async () => new Date()),
  mockGetAwaitingLead: vi.fn(
    async (): Promise<{ automationId: string; attempts: number; since: Date } | null> => null
  ),
  mockSetAwaitingLead: vi.fn(async () => {}),
  mockSendLeadEmail: vi.fn(async () => {}),
  mockSendQuickReplies: vi.fn(async () => ({})),
  mockSendAttachment: vi.fn(async (..._args: unknown[]) => ({})),
  mockSendCards: vi.fn(async (..._args: unknown[]) => ({})),
  mockTagContact: vi.fn(async (..._args: unknown[]) => {}),
}));

vi.mock("@/lib/db/client", () => ({
  prisma: mockPrisma,
}));

vi.mock("@/lib/meta/client", () => ({
  sendPrivateReply: mockSendPrivateReply,
  sendPrivateReplyWithLinkButton: mockSendPrivateReplyWithLinkButton,
  sendPrivateReplyWithButton: mockSendPrivateReplyWithButton,
  getUserFollowStatus: mockGetUserFollowStatus,
  sendDirectMessageWithButton: mockSendDirectMessageWithButton,
  sendDirectMessage: mockSendDirectMessage,
  sendDirectMessageWithLinkButton: mockSendDirectMessageWithLinkButton,
  sendCommentReply: mockSendCommentReply,
  getMediaInfo: vi.fn(async () => ({ caption: "The fridge sheet", permalink: "https://www.instagram.com/p/Df7rN5HI2Ii/" })),
  sendQuickReplies: mockSendQuickReplies,
  sendAttachment: mockSendAttachment,
  sendCards: mockSendCards,
  sendTypingOn: vi.fn(async () => ({})),
  MetaApiError: class MetaApiError extends Error {
    code: number;
    constructor(
      code: number,
      _subcode: number | undefined,
      _fbTraceId: string | undefined,
      message: string
    ) {
      super(message);
      this.code = code;
      this.name = "MetaApiError";
    }
  },
  TokenExpiredError: class TokenExpiredError extends Error {
    name = "TokenExpiredError";
  },
  RateLimitError: class RateLimitError extends Error {
    name = "RateLimitError";
  },
}));

vi.mock("@/lib/meta/oauth", () => ({
  decryptToken: mockDecryptToken,
}));

vi.mock("@/lib/utils/keyword-matcher", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/utils/keyword-matcher")>()),
  matchKeywords: mockMatchKeywords,
}));

const { mockDecideDm } = vi.hoisted(() => ({ mockDecideDm: vi.fn(async (..._args: unknown[]) => null as unknown) }));
vi.mock("@/lib/smart/dm-answer", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/smart/dm-answer")>()),
  decideDm: mockDecideDm,
}));

// The account's knowledge, skills and tools have their own tests (__tests__/knowledge-tools.test.ts).
vi.mock("@/lib/knowledge/brain", () => ({ accountBrain: vi.fn(async () => ({ knowledge: null, skills: null, tools: null })) }));

vi.mock("@/lib/utils/rate-limiter", () => ({
  reserveDMSlot: mockReserveDMSlot,
}));

vi.mock("@/lib/billing/usage", () => ({
  reserveWorkspaceDMSend: mockReserveWorkspaceDMSend,
  releaseWorkspaceDMReservation: mockReleaseWorkspaceDMReservation,
}));

vi.mock("@/lib/smart/decide", async (orig) => ({
  ...(await orig<typeof import("../lib/smart/decide")>()),
  decideSmartReply: mockDecideSmartReply,
}));
vi.mock("@/lib/smart/store", () => ({ redisSmartStore: {} }));

vi.mock("@/lib/contacts", () => ({
  isAutomationPaused: mockIsAutomationPaused,
  recordInbound: mockRecordInbound,
  getLastInbound: mockGetLastInbound,
  getAwaitingLead: mockGetAwaitingLead,
  setAwaitingLead: mockSetAwaitingLead,
  tagContact: mockTagContact,
}));
vi.mock("@/lib/notify", () => ({ notifyWorkspace: vi.fn(async () => null) }));
vi.mock("@/lib/integrations", () => ({ pushLead: vi.fn(async () => {}) }));
const { mockWritePublicReply } = vi.hoisted(() => ({ mockWritePublicReply: vi.fn(async (): Promise<string | null> => null) }));
vi.mock("@/lib/smart/public-reply", async (orig) => ({
  ...(await orig<typeof import("../lib/smart/public-reply")>()),
  writePublicReply: mockWritePublicReply,
}));
vi.mock("@/lib/email/lead-resource", () => ({ sendLeadEmail: mockSendLeadEmail }));

vi.mock("@/lib/ops/worker-health", () => ({
  recordWorkerAlert: vi.fn(),
}));

vi.mock("@/lib/queue/client", () => ({
  getDMQueue: () => ({
    add: mockQueueAdd,
  }),
  getRedisConnection: vi.fn(),
  POSTBACK_JOB_NAME: "process-postback",
  FOLLOWUP_JOB_NAME: "process-followup",
  MESSAGE_JOB_NAME: "process-message",
  TOUCH_JOB_NAME: "record-touch",
}));

vi.mock("bullmq", () => {
  function MockWorker(_name: string, processor: unknown) {
    (global as Record<string, unknown>).__dmWorkerProcessor = processor;
    return {
      on: vi.fn(),
      close: vi.fn(),
    };
  }
  return {
    Worker: MockWorker,
  };
});

import { createDMWorker, pickVariant } from "../lib/queue/dm-worker";

const usagePeriodStart = new Date("2026-05-01T00:00:00.000Z");

const mockAutomation = {
  id: "auto_789",
  workspaceId: "workspace_123",
  instagramAccountId: "ig_account_row_1",
  postId: "media_101",
  keywords: ["LINK", "PRICE"],
  dmMessage: "Hey {username}! Here is the link: https://example.com",
  isActive: true,
  wholeWordMatch: true,
  matchAnyPost: false,
  matchAnyWord: false,
  openingDmEnabled: false,
  openingDmMessage: null,
  openingDmButtonLabel: null,
  linkButtonLabel: null,
  publicReplyEnabled: false,
  publicReplyMessage: null,
  publicReplyMessages: [],
  instagramAccount: {
    id: "ig_account_row_1",
    instagramId: "ig_456",
    accessToken: "encrypted_token_abc",
  },
  workspace: {
    id: "workspace_123",
  },
  trackedLinks: [],
};

const mockJobData = {
  instagramAccountId: "ig_456",
  commentId: "comment_555",
  commentText: "I want the LINK!",
  commenterId: "commenter_999",
  commenterName: "commenter_user",
  mediaId: "media_101",
};

function getProcessor(): (job: {
  name?: string;
  data: typeof mockJobData | Record<string, unknown>;
  id: string;
  attemptsMade: number;
}) => Promise<void> {
  createDMWorker();
  return (global as Record<string, unknown>).__dmWorkerProcessor as (job: {
    name?: string;
    data: typeof mockJobData | Record<string, unknown>;
    id: string;
    attemptsMade: number;
  }) => Promise<void>;
}

function createMockJob(data: Record<string, unknown> = mockJobData) {
  return {
    data,
    id: "job_001",
    attemptsMade: 0,
  };
}

function createMockPostbackJob(
  data: Record<string, unknown> = {
    instagramAccountId: "ig_456",
    userId: "commenter_999",
    payload: "reveal:auto_789",
  }
) {
  return {
    name: "process-postback",
    data,
    id: "postback_job_001",
    attemptsMade: 0,
  };
}

beforeEach(() => {
  vi.clearAllMocks();

  mockPrisma.automation.findMany.mockResolvedValue([mockAutomation]);
  mockPrisma.automation.findFirst.mockResolvedValue(null);
  mockPrisma.dmLog.findUnique.mockResolvedValue(null);
  mockPrisma.dmLog.create.mockResolvedValue({});
  // Two different lookups share findFirst: the cross-campaign private-reply
  // check (keyed on status SENT) and the postback's name lookup. Only the
  // latter should resolve by default, or every comment would look like a
  // duplicate of an already-answered one.
  mockPrisma.dmLog.findFirst.mockImplementation(
    async (args: { where?: { status?: string } } = {}) =>
      args.where?.status === "SENT" ? null : { commenterName: "commenter_user" }
  );
  mockPrisma.dmLog.upsert.mockResolvedValue({});
  mockPrisma.dmLog.update.mockResolvedValue({});
  mockPrisma.instagramAccount.findUnique.mockResolvedValue({
    workspaceId: "workspace_123",
  });
  mockPrisma.operationalEvent.create.mockResolvedValue({});
  mockDecryptToken.mockReturnValue("decrypted_token");
  mockMatchKeywords.mockReturnValue({ matched: true, matchedKeyword: "LINK" });
  mockReserveWorkspaceDMSend.mockResolvedValue({
    allowed: true,
    reserved: true,
    remaining: 100,
    limit: 2000,
    periodStart: usagePeriodStart,
  });
  mockReserveDMSlot.mockResolvedValue({
    allowed: true,
    currentCount: 11,
    remainingDMs: 179,
    shouldRequeue: false,
    requeueDelayMs: 0,
    shouldSkip: false,
    reserved: true,
  });
  mockReleaseWorkspaceDMReservation.mockResolvedValue({ count: 1 });
  mockSendPrivateReply.mockResolvedValue({
    recipient_id: "commenter_999",
    message_id: "msg_001",
  });
  mockSendPrivateReplyWithLinkButton.mockResolvedValue({
    recipient_id: "commenter_999",
    message_id: "msg_002",
  });
  mockSendPrivateReplyWithButton.mockResolvedValue({
    recipient_id: "commenter_999",
    message_id: "msg_003",
  });
  mockSendDirectMessageWithButton.mockResolvedValue({
    recipient_id: "commenter_999",
    message_id: "msg_004",
  });
  mockSendDirectMessage.mockResolvedValue({
    recipient_id: "commenter_999",
    message_id: "msg_005",
  });
  mockSendDirectMessageWithLinkButton.mockResolvedValue({
    recipient_id: "commenter_999",
    message_id: "msg_006",
  });
  mockGetUserFollowStatus.mockResolvedValue(true);
});

describe("DM Worker — comments left on an ad", () => {
  it("also matches the organic post the ad was created from", async () => {
    const processor = getProcessor();

    // A boosted post: the comment carries the ad's media id, while the
    // campaign is bound to the post the ad was made from. Without the second
    // id in the query the comment matches nothing and is dropped silently.
    await processor(
      createMockJob({
        ...mockJobData,
        mediaId: "ad_media_999",
        originalMediaId: "media_101",
      })
    );

    expect(mockPrisma.automation.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          OR: [
            { postId: "ad_media_999" },
            { postId: "media_101" },
            { matchAnyPost: true },
          ],
        }),
      })
    );
    expect(mockSendPrivateReply).toHaveBeenCalled();
  });
});

describe("DM Worker — Full Pipeline", () => {
  it("should send a private reply for a matching comment", async () => {
    const processor = getProcessor();

    await processor(createMockJob());

    expect(mockPrisma.automation.findMany).toHaveBeenCalledWith({
      where: {
        OR: [{ postId: "media_101" }, { matchAnyPost: true }],
        isActive: true,
        instagramAccount: { instagramId: "ig_456" },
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
    expect(mockMatchKeywords).toHaveBeenCalledWith(
      "I want the LINK!",
      ["LINK", "PRICE"],
      true
    );
    expect(mockReserveWorkspaceDMSend).toHaveBeenCalledWith("workspace_123");
    expect(mockReserveDMSlot).toHaveBeenCalledWith("ig_456", 0);
    expect(mockDecryptToken).toHaveBeenCalledWith("encrypted_token_abc");
    expect(mockSendPrivateReply).toHaveBeenCalledWith(
      "decrypted_token",
      "ig_456",
      "comment_555",
      "Hey commenter_user! Here is the link: https://example.com"
    );
    expect(mockReleaseWorkspaceDMReservation).not.toHaveBeenCalled();
    expect(mockPrisma.dmLog.update).toHaveBeenCalledWith({
      where: {
        automationId_commentId: {
          automationId: "auto_789",
          commentId: "comment_555",
        },
      },
      data: expect.objectContaining({ status: "SENT" }),
    });
  });

  it("should skip when no automations match the media", async () => {
    mockPrisma.automation.findMany.mockResolvedValue([]);
    const processor = getProcessor();

    await processor(createMockJob());

    expect(mockSendPrivateReply).not.toHaveBeenCalled();
    expect(mockPrisma.dmLog.upsert).not.toHaveBeenCalled();
  });

  it("should skip when keywords do not match", async () => {
    mockMatchKeywords.mockReturnValue({ matched: false, matchedKeyword: null });
    const processor = getProcessor();

    await processor(createMockJob());

    expect(mockSendPrivateReply).not.toHaveBeenCalled();
    expect(mockReserveWorkspaceDMSend).not.toHaveBeenCalled();
  });

  it("should skip duplicate comments already sent", async () => {
    mockPrisma.dmLog.findUnique.mockResolvedValue({
      id: "existing_log",
      status: "SENT",
    });
    const processor = getProcessor();

    await processor(createMockJob());

    expect(mockSendPrivateReply).not.toHaveBeenCalled();
    expect(mockReserveWorkspaceDMSend).not.toHaveBeenCalled();
  });

  it("should skip when monthly plan limit is reached", async () => {
    mockReserveWorkspaceDMSend.mockResolvedValue({
      allowed: false,
      reserved: false,
      remaining: 0,
      limit: 100,
      periodStart: usagePeriodStart,
    });

    const processor = getProcessor();
    await processor(createMockJob());

    expect(mockReserveDMSlot).not.toHaveBeenCalled();
    expect(mockSendPrivateReply).not.toHaveBeenCalled();
    expect(mockPrisma.dmLog.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ status: "SKIPPED_PLAN_LIMIT" }),
      })
    );
  });

  it("should requeue and release monthly usage when rate limited", async () => {
    mockReserveDMSlot.mockResolvedValue({
      allowed: false,
      currentCount: 190,
      remainingDMs: 0,
      shouldRequeue: true,
      requeueDelayMs: 1800000,
      shouldSkip: false,
      reserved: false,
    });

    const processor = getProcessor();
    await processor(createMockJob());

    expect(mockReleaseWorkspaceDMReservation).toHaveBeenCalledWith(
      "workspace_123",
      usagePeriodStart
    );
    expect(mockSendPrivateReply).not.toHaveBeenCalled();
    expect(mockQueueAdd).toHaveBeenCalledWith(
      "process-comment",
      expect.objectContaining({
        commentId: "comment_555",
        requeueAttempt: 1,
      }),
      expect.objectContaining({
        delay: 1800000,
        jobId: "comment_ig_456_comment_555_retry_1",
      })
    );
  });

  it("should skip with SKIPPED_RATE_LIMIT after max requeue attempts", async () => {
    mockReserveDMSlot.mockResolvedValue({
      allowed: false,
      currentCount: 190,
      remainingDMs: 0,
      shouldRequeue: false,
      requeueDelayMs: 0,
      shouldSkip: true,
      reserved: false,
    });

    const processor = getProcessor();
    await processor(createMockJob());

    expect(mockReleaseWorkspaceDMReservation).toHaveBeenCalledWith(
      "workspace_123",
      usagePeriodStart
    );
    expect(mockPrisma.dmLog.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ status: "SKIPPED_RATE_LIMIT" }),
      })
    );
    expect(mockSendPrivateReply).not.toHaveBeenCalled();
  });

  it("should log FAILED, release usage, and re-throw when private reply sending fails", async () => {
    const error = new Error("API Error");
    mockSendPrivateReply.mockRejectedValue(error);

    const processor = getProcessor();

    await expect(processor(createMockJob())).rejects.toThrow("API Error");
    expect(mockReleaseWorkspaceDMReservation).toHaveBeenCalledWith(
      "workspace_123",
      usagePeriodStart
    );
    expect(mockPrisma.dmLog.update).toHaveBeenCalledWith({
      where: {
        automationId_commentId: {
          automationId: "auto_789",
          commentId: "comment_555",
        },
      },
      data: expect.objectContaining({
        status: "FAILED",
        errorMessage: "API Error",
      }),
    });
  });

  it("should handle missing access token", async () => {
    mockPrisma.automation.findMany.mockResolvedValue([
      {
        ...mockAutomation,
        instagramAccount: {
          ...mockAutomation.instagramAccount,
          accessToken: null,
        },
      },
    ]);

    const processor = getProcessor();
    await processor(createMockJob());

    expect(mockPrisma.dmLog.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        create: expect.objectContaining({
          status: "FAILED",
          errorMessage: "No Instagram access token available",
        }),
      })
    );
    expect(mockReserveWorkspaceDMSend).not.toHaveBeenCalled();
    expect(mockSendPrivateReply).not.toHaveBeenCalled();
  });

  it("should use 'there' when commenter name is not available", async () => {
    const processor = getProcessor();
    const jobDataWithoutName = {
      instagramAccountId: mockJobData.instagramAccountId,
      commentId: mockJobData.commentId,
      commentText: mockJobData.commentText,
      commenterId: mockJobData.commenterId,
      mediaId: mockJobData.mediaId,
    };

    await processor(createMockJob(jobDataWithoutName as typeof mockJobData));

    expect(mockSendPrivateReply).toHaveBeenCalledWith(
      "decrypted_token",
      "ig_456",
      "comment_555",
      "Hey there! Here is the link: https://example.com"
    );
  });

  it("should deliver tracked links as web_url buttons (one or two)", async () => {
    mockPrisma.automation.findMany.mockResolvedValue([
      {
        ...mockAutomation,
        dmMessage: "Hey {username}! Here is the offer: {link}",
        linkButtonLabel: "Get offer",
        trackedLinks: [
          {
            slug: "abc123",
            label: "Primary campaign link",
            destinationUrl: "https://example.com",
          },
          {
            slug: "def456",
            label: "Book a call",
            destinationUrl: "https://example.com/book",
          },
        ],
      },
    ]);

    const processor = getProcessor();
    await processor(createMockJob());

    // Primary button title comes from linkButtonLabel; the second from its
    // own stored label. Both point at their tracked /r/<slug> URLs.
    expect(mockSendPrivateReplyWithLinkButton).toHaveBeenCalledWith(
      "decrypted_token",
      "ig_456",
      "comment_555",
      "Hey commenter_user! Here is the offer:",
      [
        { title: "Get offer", url: expect.stringMatching(/^http:\/\/localhost:3000\/r\/abc123\?s=[A-Za-z0-9]{8,}$/) },
        { title: "Book a call", url: expect.stringMatching(/^http:\/\/localhost:3000\/r\/def456\?s=[A-Za-z0-9]{8,}$/) },
      ]
    );
  });

  it("should send a follow-gate prompt when a non-follower comments", async () => {
    mockGetUserFollowStatus.mockResolvedValue(false); // not following yet
    mockPrisma.automation.findMany.mockResolvedValue([
      {
        ...mockAutomation,
        requireFollow: true,
        followPromptMessage: "Follow me first {username}, then tap 👇",
        followPromptButtonLabel: "I'm following ✅",
        trackedLinks: [
          {
            slug: "abc123",
            label: "Primary campaign link",
            destinationUrl: "https://example.com",
          },
        ],
      },
    ]);

    const processor = getProcessor();
    await processor(createMockJob());

    // The follow prompt goes out with a `followcheck:` postback button; the
    // link is NOT delivered yet.
    expect(mockSendPrivateReplyWithButton).toHaveBeenCalledWith(
      "decrypted_token",
      "ig_456",
      "comment_555",
      "Follow me first commenter_user, then tap 👇",
      "I'm following ✅",
      "followcheck:auto_789"
    );
    expect(mockSendPrivateReplyWithLinkButton).not.toHaveBeenCalled();
    expect(mockSendPrivateReply).not.toHaveBeenCalled();
  });

  it("should skip the prompt and send the link when the commenter already follows", async () => {
    mockGetUserFollowStatus.mockResolvedValue(true); // already following
    mockPrisma.automation.findMany.mockResolvedValue([
      {
        ...mockAutomation,
        requireFollow: true,
        followPromptMessage: "Follow me first, then tap 👇",
        followPromptButtonLabel: "I'm following ✅",
        dmMessage: "Hey {username}! Here is the offer: {link}",
        linkButtonLabel: "Get offer",
        trackedLinks: [
          {
            slug: "abc123",
            label: "Primary campaign link",
            destinationUrl: "https://example.com",
          },
        ],
      },
    ]);

    const processor = getProcessor();
    await processor(createMockJob());

    // Confirmed follower: no prompt, link delivered right away.
    expect(mockSendPrivateReplyWithButton).not.toHaveBeenCalled();
    expect(mockSendPrivateReplyWithLinkButton).toHaveBeenCalledWith(
      "decrypted_token",
      "ig_456",
      "comment_555",
      "Hey commenter_user! Here is the offer:",
      [{ title: "Get offer", url: expect.stringMatching(/^http:\/\/localhost:3000\/r\/abc123\?s=[A-Za-z0-9]{8,}$/) }]
    );
  });

  it("should send the opening DM first (routing to the follow check) when both opening DM and follow-gate are on", async () => {
    mockPrisma.automation.findMany.mockResolvedValue([
      {
        ...mockAutomation,
        openingDmEnabled: true,
        openingDmMessage: "Hey {username}, welcome!",
        openingDmButtonLabel: "Get the link",
        requireFollow: true,
        followPromptButtonLabel: "I'm following ✅",
        trackedLinks: [
          {
            slug: "abc123",
            label: "Primary campaign link",
            destinationUrl: "https://example.com",
          },
        ],
      },
    ]);

    const processor = getProcessor();
    await processor(createMockJob());

    // Opening DM goes out first; its button routes into the follow check.
    expect(mockSendPrivateReplyWithButton).toHaveBeenCalledWith(
      "decrypted_token",
      "ig_456",
      "comment_555",
      "Hey commenter_user, welcome!",
      "Get the link",
      "followcheck:auto_789"
    );
    // Follow status is verified on the tap, not at comment time.
    expect(mockGetUserFollowStatus).not.toHaveBeenCalled();
    expect(mockSendPrivateReplyWithLinkButton).not.toHaveBeenCalled();
  });

  it("should deliver the next DM from a read fallback when no button tap has sent it yet", async () => {
    mockPrisma.automation.findMany.mockResolvedValue([]);
    mockPrisma.automation.findFirst.mockResolvedValue({
      ...mockAutomation,
      trackedLinks: [],
    });

    const processor = getProcessor();
    await processor(
      createMockPostbackJob({
        instagramAccountId: "ig_456",
        userId: "commenter_999",
        payload: "reveal:auto_789",
        fallback: true,
      })
    );

    expect(mockPrisma.dmLog.findUnique).toHaveBeenCalledWith({
      where: {
        automationId_commentId: {
          automationId: "auto_789",
          commentId: "reveal:commenter_999",
        },
      },
    });
    expect(mockSendDirectMessage).toHaveBeenCalledWith(
      "decrypted_token",
      "ig_456",
      "commenter_999",
      "Hey commenter_user! Here is the link: https://example.com"
    );
  });

  it("should not deliver a read fallback when the button tap already sent the reveal", async () => {
    mockPrisma.automation.findMany.mockResolvedValue([]);
    mockPrisma.automation.findFirst.mockResolvedValue({
      ...mockAutomation,
      trackedLinks: [],
    });
    mockPrisma.dmLog.findUnique.mockResolvedValue({
      id: "existing_reveal",
      status: "SENT",
    });

    const processor = getProcessor();
    await processor(
      createMockPostbackJob({
        instagramAccountId: "ig_456",
        userId: "commenter_999",
        payload: "reveal:auto_789",
        fallback: true,
      })
    );

    expect(mockSendDirectMessage).not.toHaveBeenCalled();
    expect(mockReserveWorkspaceDMSend).not.toHaveBeenCalled();
  });

  it("should not let a read fallback bypass the follow gate", async () => {
    mockPrisma.automation.findMany.mockResolvedValue([]);
    mockPrisma.automation.findFirst.mockResolvedValue({
      ...mockAutomation,
      requireFollow: true,
      trackedLinks: [],
    });
    mockGetUserFollowStatus.mockResolvedValue(false); // still not following

    const processor = getProcessor();
    await processor(
      createMockPostbackJob({
        instagramAccountId: "ig_456",
        userId: "commenter_999",
        payload: "reveal:auto_789",
        fallback: true,
      })
    );

    // Non-follower on a read fallback: no link, and no re-prompt spam either.
    expect(mockSendDirectMessage).not.toHaveBeenCalled();
    expect(mockSendDirectMessageWithButton).not.toHaveBeenCalled();
    expect(mockReserveWorkspaceDMSend).not.toHaveBeenCalled();
  });

  it("should deliver a follow-gated read fallback once the user follows", async () => {
    mockPrisma.automation.findMany.mockResolvedValue([]);
    mockPrisma.automation.findFirst.mockResolvedValue({
      ...mockAutomation,
      requireFollow: true,
      trackedLinks: [],
    });
    mockGetUserFollowStatus.mockResolvedValue(true);

    const processor = getProcessor();
    await processor(
      createMockPostbackJob({
        instagramAccountId: "ig_456",
        userId: "commenter_999",
        payload: "reveal:auto_789",
        fallback: true,
      })
    );

    expect(mockSendDirectMessage).toHaveBeenCalledWith(
      "decrypted_token",
      "ig_456",
      "commenter_999",
      "Hey commenter_user! Here is the link: https://example.com"
    );
  });

  it("should not log a failure when a read fallback hits a closed messaging window", async () => {
    mockPrisma.automation.findMany.mockResolvedValue([]);
    mockPrisma.automation.findFirst.mockResolvedValue({
      ...mockAutomation,
      trackedLinks: [],
    });
    mockSendDirectMessage.mockRejectedValue(
      new Error("This message is sent outside of allowed window.")
    );

    const processor = getProcessor();
    // The window cannot reopen on its own, so this must not throw (no retries)
    // and must not leave a FAILED row the user can do nothing about.
    await expect(
      processor(
        createMockPostbackJob({
          instagramAccountId: "ig_456",
          userId: "commenter_999",
          payload: "reveal:auto_789",
          fallback: true,
        })
      )
    ).resolves.toBeUndefined();

    expect(mockPrisma.dmLog.upsert).not.toHaveBeenCalled();
    expect(mockReleaseWorkspaceDMReservation).toHaveBeenCalled();
  });

  it("should still log a failure for a real button tap that fails", async () => {
    mockPrisma.automation.findMany.mockResolvedValue([]);
    mockPrisma.automation.findFirst.mockResolvedValue({
      ...mockAutomation,
      trackedLinks: [],
    });
    mockSendDirectMessage.mockRejectedValue(new Error("boom"));

    const processor = getProcessor();
    await expect(
      processor(
        createMockPostbackJob({
          instagramAccountId: "ig_456",
          userId: "commenter_999",
          payload: "reveal:auto_789",
        })
      )
    ).rejects.toThrow("boom");

    expect(mockPrisma.dmLog.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        update: expect.objectContaining({ status: "FAILED" }),
      })
    );
  });
});

describe("DM Worker — one private reply per comment", () => {
  it("a comment matching START, TOOLS and BUILD gets exactly one answer: the earliest keyword's campaign", async () => {
    mockMatchKeywords.mockReturnValue({ matched: true, matchedKeyword: "x" });
    mockPrisma.automation.findMany.mockResolvedValue(
      ["BUILD", "START", "TOOLS"].map((k) => ({ ...mockAutomation, id: `auto_${k}`, name: k, keywords: [k] }))
    );
    await getProcessor()(createMockJob({ ...mockJobData, commentText: "start, tools or build? all of it" }));
    expect(mockSendPrivateReply.mock.calls.length + mockSendPrivateReplyWithLinkButton.mock.calls.length).toBe(1);
    const logged = mockPrisma.dmLog.create.mock.calls.map((c) => (c[0] as { data: { automationId: string } }).data.automationId);
    expect(new Set(logged)).toEqual(new Set(["auto_START"]));
  });

  it("should skip a campaign when another already used the comment's private reply", async () => {
    mockPrisma.dmLog.findFirst.mockImplementation(
      async (args: { where?: { status?: string } } = {}) =>
        args.where?.status === "SENT"
          ? { automation: { name: "slipnote 1" } }
          : { commenterName: "commenter_user" }
    );

    const processor = getProcessor();
    await processor(createMockJob());

    expect(mockSendPrivateReply).not.toHaveBeenCalled();
    expect(mockReserveWorkspaceDMSend).not.toHaveBeenCalled();
    expect(mockPrisma.dmLog.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          status: "SKIPPED_DEDUP",
          errorMessage: expect.stringContaining("slipnote 1"),
        }),
      })
    );
  });

  it("should not fall back to a plain-text private reply when the window is the problem", async () => {
    mockPrisma.automation.findMany.mockResolvedValue([
      {
        ...mockAutomation,
        trackedLinks: [
          { slug: "abc123", label: null, destinationUrl: "https://example.com" },
        ],
      },
    ]);
    mockSendPrivateReplyWithLinkButton.mockRejectedValue(
      new Error("The comment is invalid for a private reply")
    );

    const processor = getProcessor();
    await expect(processor(createMockJob())).rejects.toThrow(
      "The comment is invalid for a private reply"
    );

    // A text retry on the same comment would fail identically and overwrite the
    // real reason, so it must not be attempted.
    expect(mockSendPrivateReply).not.toHaveBeenCalled();
    expect(mockPrisma.dmLog.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          status: "FAILED",
          errorMessage: "The comment is invalid for a private reply",
        }),
      })
    );
  });

  it("should still fall back to plain text when the button template itself is rejected", async () => {
    mockPrisma.automation.findMany.mockResolvedValue([
      {
        ...mockAutomation,
        trackedLinks: [
          { slug: "abc123", label: null, destinationUrl: "https://example.com" },
        ],
      },
    ]);
    mockSendPrivateReplyWithLinkButton.mockRejectedValue(
      new Error("Unsupported message template")
    );

    const processor = getProcessor();
    await processor(createMockJob());

    expect(mockSendPrivateReply).toHaveBeenCalled();
    expect(mockPrisma.dmLog.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ status: "SENT" }),
      })
    );
  });
});

describe("DM Worker — DM keyword trigger", () => {
  const dmTriggerAutomation = {
    ...mockAutomation,
    dmTriggerEnabled: true,
    requireFollow: false,
    followPromptMessage: null,
    followPromptButtonLabel: null,
  };

  function createMockMessageJob(data: Record<string, unknown> = {}) {
    return {
      name: "process-message",
      data: {
        instagramAccountId: "ig_456",
        messageId: "mid_abc",
        messageText: "can I get the LINK?",
        senderId: "commenter_999",
        ...data,
      },
      id: "message_job_001",
      attemptsMade: 0,
    };
  }

  beforeEach(() => {
    mockPrisma.automation.findMany.mockResolvedValue([dmTriggerAutomation]);
  });

  it("should reply to a DM whose text matches the campaign keywords", async () => {
    const processor = getProcessor();
    await processor(createMockMessageJob());

    expect(mockPrisma.automation.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          dmTriggerEnabled: true,
          isActive: true,
        }),
      })
    );
    expect(mockSendDirectMessage).toHaveBeenCalledWith(
      "decrypted_token",
      "ig_456",
      "commenter_999",
      "Hey commenter_user! Here is the link: https://example.com"
    );
    // Never a private reply — there is no comment to reply to.
    expect(mockSendPrivateReply).not.toHaveBeenCalled();
  });

  it("should not reply when the DM text matches no keyword", async () => {
    mockMatchKeywords.mockReturnValue({ matched: false, matchedKeyword: null });

    const processor = getProcessor();
    await processor(createMockMessageJob({ messageText: "hello there" }));

    expect(mockSendDirectMessage).not.toHaveBeenCalled();
    expect(mockSendDirectMessageWithLinkButton).not.toHaveBeenCalled();
  });

  it("should log the reply against the inbound message id for dedup", async () => {
    const processor = getProcessor();
    await processor(createMockMessageJob());

    expect(mockPrisma.dmLog.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          automationId_commentId: {
            automationId: "auto_789",
            commentId: "dm:mid_abc",
          },
        },
        create: expect.objectContaining({
          commenterId: "commenter_999",
          commentText: "can I get the LINK?",
          matchedKeyword: "LINK",
          status: "SENT",
        }),
      })
    );
  });

  it("should not re-send when this message was already answered", async () => {
    mockPrisma.dmLog.findUnique.mockResolvedValue({ status: "SENT" });

    const processor = getProcessor();
    await processor(createMockMessageJob());

    expect(mockSendDirectMessage).not.toHaveBeenCalled();
    expect(mockReserveWorkspaceDMSend).not.toHaveBeenCalled();
  });

  it("should send the link as buttons when the campaign has tracked links", async () => {
    mockPrisma.automation.findMany.mockResolvedValue([
      {
        ...dmTriggerAutomation,
        linkButtonLabel: "Get it",
        trackedLinks: [
          {
            slug: "abc123",
            label: "Get it",
            destinationUrl: "https://example.com/offer",
          },
        ],
      },
    ]);

    const processor = getProcessor();
    await processor(createMockMessageJob());

    expect(mockSendDirectMessageWithLinkButton).toHaveBeenCalled();
    expect(mockSendDirectMessage).not.toHaveBeenCalled();
  });

  it("should send the follow prompt instead of the link to a non-follower", async () => {
    mockPrisma.automation.findMany.mockResolvedValue([
      { ...dmTriggerAutomation, requireFollow: true },
    ]);
    mockGetUserFollowStatus.mockResolvedValue(false);

    const processor = getProcessor();
    await processor(createMockMessageJob());

    expect(mockSendDirectMessageWithButton).toHaveBeenCalledWith(
      "decrypted_token",
      "ig_456",
      "commenter_999",
      expect.any(String),
      "I'm following ✅",
      "followcheck:auto_789"
    );
    expect(mockSendDirectMessage).not.toHaveBeenCalled();
  });

  // First contact, so the gate is fail-closed like processComment: an
  // unverifiable status must not hand out the link.
  it("should send the follow prompt when follow status cannot be verified", async () => {
    mockPrisma.automation.findMany.mockResolvedValue([
      { ...dmTriggerAutomation, requireFollow: true },
    ]);
    mockGetUserFollowStatus.mockResolvedValue(null);

    const processor = getProcessor();
    await processor(createMockMessageJob());

    expect(mockSendDirectMessageWithButton).toHaveBeenCalled();
    expect(mockSendDirectMessage).not.toHaveBeenCalled();
  });

  it("should skip and log when the workspace is over its monthly limit", async () => {
    mockReserveWorkspaceDMSend.mockResolvedValue({
      allowed: false,
      reserved: false,
      remaining: 0,
      limit: 2000,
      periodStart: usagePeriodStart,
    });

    const processor = getProcessor();
    await processor(createMockMessageJob());

    expect(mockSendDirectMessage).not.toHaveBeenCalled();
    expect(mockPrisma.dmLog.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        create: expect.objectContaining({ status: "SKIPPED_PLAN_LIMIT" }),
      })
    );
  });

  it("should release the usage reservation and rethrow when the send fails", async () => {
    mockSendDirectMessage.mockRejectedValue(new Error("Meta is down"));

    const processor = getProcessor();
    await expect(processor(createMockMessageJob())).rejects.toThrow(
      "Meta is down"
    );

    expect(mockReleaseWorkspaceDMReservation).toHaveBeenCalledWith(
      "workspace_123",
      usagePeriodStart
    );
    expect(mockPrisma.dmLog.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        create: expect.objectContaining({ status: "FAILED" }),
      })
    );
  });
});

describe("DM Worker — automation paused for a person", () => {
  it("sends nothing on a comment, a DM or a button tap from a paused person", async () => {
    mockIsAutomationPaused.mockResolvedValue(true);
    const processor = getProcessor();
    await processor(createMockJob());
    await processor(createMockPostbackJob());
    await processor({
      name: "process-message",
      data: { instagramAccountId: "ig_456", messageId: "m1", messageText: "LINK", senderId: "commenter_999" },
      id: "j",
      attemptsMade: 0,
    });
    expect(mockSendPrivateReply).not.toHaveBeenCalled();
    expect(mockSendDirectMessage).not.toHaveBeenCalled();
    expect(mockSendDirectMessageWithLinkButton).not.toHaveBeenCalled();
    expect(mockPrisma.automation.findMany).not.toHaveBeenCalled();
    mockIsAutomationPaused.mockResolvedValue(false);
  });
});

describe("DM Worker — Smart replies", () => {
  const smartAutomation = {
    ...mockAutomation,
    smartRepliesEnabled: true,
    smartResourceDescription: "the free guide",
    smartApprovalFirstN: 0,
    instagramAccount: {
      ...mockAutomation.instagramAccount,
      brandVoice: "warm",
      smartProvider: "gemini",
      smartDailyLimit: 100,
    },
  };
  const decision = {
    category: "keyword_in_sentence",
    ignore: false,
    sendResource: true,
    publicReply: "Sent it your way!",
    dmOpener: "Here you go.",
    source: "model",
    provider: "gemini",
    matchedKeyword: "LINK",
  };

  beforeEach(() => {
    mockPrisma.automation.findMany.mockResolvedValue([smartAutomation]);
    mockPrisma.smartReply.findMany.mockResolvedValue([]);
    mockDecideSmartReply.mockResolvedValue(decision);
  });

  it("posts the model's reply and opens the DM with its line when no approval is needed", async () => {
    await getProcessor()(createMockJob());
    const { sendCommentReply } = await import("@/lib/meta/client");
    expect(sendCommentReply).toHaveBeenCalledWith("decrypted_token", "comment_555", "Sent it your way!");
    expect(mockSendPrivateReply).toHaveBeenCalledWith(
      "decrypted_token",
      "ig_456",
      "comment_555",
      expect.stringMatching(/^Here you go\.\n\nHey commenter_user!/)
    );
    expect(mockPrisma.smartReply.upsert).toHaveBeenCalledWith(
      expect.objectContaining({ create: expect.objectContaining({ status: "SENT" }) })
    );
  });

  it("holds a model-written reply for approval and sends nothing", async () => {
    mockPrisma.automation.findMany.mockResolvedValue([{ ...smartAutomation, smartApprovalFirstN: 5 }]);
    await getProcessor()(createMockJob());
    expect(mockPrisma.smartReply.upsert).toHaveBeenCalledWith(
      expect.objectContaining({ create: expect.objectContaining({ status: "PENDING_APPROVAL" }) })
    );
    expect(mockSendPrivateReply).not.toHaveBeenCalled();
    expect(mockPrisma.dmLog.create).not.toHaveBeenCalled();
  });

  it("ignores spam: logged, nothing sent", async () => {
    mockDecideSmartReply.mockResolvedValue({ ...decision, category: "spam", ignore: true, sendResource: false, publicReply: null });
    await getProcessor()(createMockJob());
    expect(mockPrisma.smartReply.upsert).toHaveBeenCalledWith(
      expect.objectContaining({ create: expect.objectContaining({ status: "IGNORED" }) })
    );
    expect(mockSendPrivateReply).not.toHaveBeenCalled();
  });

  it("acts on an approved decision without asking the model again", async () => {
    mockPrisma.smartReply.findMany.mockResolvedValue([{ ...decision, automationId: smartAutomation.id, status: "APPROVED" }]);
    await getProcessor()(createMockJob());
    expect(mockDecideSmartReply).not.toHaveBeenCalled();
    expect(mockSendPrivateReply).toHaveBeenCalled();
  });

  it("does not act twice on a comment already decided", async () => {
    mockPrisma.smartReply.findMany.mockResolvedValue([{ ...decision, automationId: smartAutomation.id, status: "REJECTED" }]);
    await getProcessor()(createMockJob());
    expect(mockSendPrivateReply).not.toHaveBeenCalled();
  });

  it("sends only the public reply when there is no resource to send", async () => {
    mockDecideSmartReply.mockResolvedValue({ ...decision, category: "question", sendResource: false, dmOpener: null });
    await getProcessor()(createMockJob());
    expect(mockSendPrivateReply).not.toHaveBeenCalled();
    expect(mockPrisma.dmLog.update).toHaveBeenCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ status: "SKIPPED_NO_MATCH" }) })
    );
  });
});

describe("DM Worker — story triggers", () => {
  const job = (data: Record<string, unknown>) => ({
    name: "process-message",
    data: { instagramAccountId: "ig_456", messageId: "mid_1", messageText: "", senderId: "commenter_999", ...data },
    id: "j",
    attemptsMade: 0,
  });

  it("looks only at story-mention campaigns for a mention, and fires without keywords", async () => {
    mockMatchKeywords.mockReturnValue({ matched: false, matchedKeyword: null });
    mockPrisma.automation.findMany.mockResolvedValue([{ ...mockAutomation, storyMentionTriggerEnabled: true }]);
    await getProcessor()(job({ kind: "story_mention" }));
    expect(mockPrisma.automation.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: expect.objectContaining({ storyMentionTriggerEnabled: true }) })
    );
    expect(mockSendDirectMessage).toHaveBeenCalled();
  });

  it("matches keywords on a story reply, against story-reply campaigns only", async () => {
    mockPrisma.automation.findMany.mockResolvedValue([{ ...mockAutomation, storyReplyTriggerEnabled: true }]);
    await getProcessor()(job({ kind: "story_reply", messageText: "LINK" }));
    const where = mockPrisma.automation.findMany.mock.calls[0][0].where;
    expect(where.storyReplyTriggerEnabled).toBe(true);
    expect(where.dmTriggerEnabled).toBeUndefined();
    expect(mockMatchKeywords).toHaveBeenCalledWith("LINK", mockAutomation.keywords, true);
  });
});

describe("DM Worker — welcome message and ice breakers", () => {
  const dm = (data: Record<string, unknown> = {}) => ({
    name: "process-message",
    data: { instagramAccountId: "ig_456", messageId: "mid_w", messageText: "hello there", senderId: "new_person", ...data },
    id: "j",
    attemptsMade: 0,
  });
  const account = {
    accessToken: "enc",
    welcomeMessageEnabled: true,
    welcomeMessage: "Hi! Thanks for writing.",
    iceBreakers: [{ question: "What is it?", answer: "A calmer week, in one app." }],
  };

  beforeEach(() => {
    mockPrisma.automation.findMany.mockResolvedValue([]);
    mockPrisma.instagramAccount.findUnique.mockResolvedValue(account);
  });

  it("welcomes someone new whose first DM no campaign answers", async () => {
    mockRecordInbound.mockResolvedValueOnce({ firstContact: true });
    await getProcessor()(dm());
    expect(mockSendDirectMessage).toHaveBeenCalledWith("decrypted_token", "ig_456", "new_person", "Hi! Thanks for writing.");
  });

  it("answers a DM in the account's own name, never another brand's", async () => {
    mockPrisma.instagramAccount.findUnique.mockResolvedValue({ ...account, welcomeMessageEnabled: false, smartDmAnswersEnabled: true, name: "Rabee", username: "rabeehanzla", workspaceId: "workspace_123" });
    mockDecideDm.mockResolvedValueOnce({ category: "question", reply: "Happy to help." });
    await getProcessor()(dm({ messageText: "is the thing from your reel free?" }));
    expect(mockDecideDm).toHaveBeenCalledWith(expect.objectContaining({ brand: "Rabee" }));
    expect(mockSendDirectMessage).toHaveBeenCalledWith("decrypted_token", "ig_456", "new_person", "Happy to help.");
  });

  it("does not welcome someone who wrote before", async () => {
    await getProcessor()(dm());
    expect(mockSendDirectMessage).not.toHaveBeenCalled();
  });

  it("does not welcome when a campaign answered instead", async () => {
    mockRecordInbound.mockResolvedValueOnce({ firstContact: true });
    mockPrisma.automation.findMany.mockResolvedValue([{ ...mockAutomation, dmTriggerEnabled: true }]);
    await getProcessor()(dm({ messageText: "LINK" }));
    expect(mockSendDirectMessage).not.toHaveBeenCalledWith(expect.anything(), expect.anything(), expect.anything(), "Hi! Thanks for writing.");
  });

  it("answers a tapped ice breaker with its saved answer", async () => {
    await getProcessor()(createMockPostbackJob({ instagramAccountId: "ig_456", userId: "u1", payload: "icebreaker:0" }));
    expect(mockSendDirectMessage).toHaveBeenCalledWith("decrypted_token", "ig_456", "u1", "A calmer week, in one app.");
    expect(mockRecordInbound).toHaveBeenCalledWith("ig_456", "u1");
  });
});

describe("DM Worker — quick replies, follow-up sequences, lead capture", () => {
  const flow = {
    ...mockAutomation,
    dmTriggerEnabled: true,
    trackedLinks: [{ slug: "abc", label: null, destinationUrl: "https://x.test" }],
    linkButtonLabel: "Get it",
    followUpEnabled: true,
    followUpMessage: "Did it help?",
    followUpDelayMinutes: 30,
    followUpSteps: [{ delayMinutes: 60, message: "One more tip" }],
    followUpStopOnReply: true,
    quickReplyQuestion: "Want the advanced version?",
    quickReplies: [{ title: "Yes please", reply: "Here's the advanced one." }],
    leadCaptureEnabled: false,
    leadCaptureType: "email",
    leadCapturePrompt: null,
    instagramAccount: {
      ...mockAutomation.instagramAccount,
      username: "brand",
      leadEmailFromName: "Brand",
      leadEmailLogoUrl: null,
      leadEmailColor: "#ff0000",
    },
  };
  const dm = (data: Record<string, unknown> = {}) => ({
    name: "process-message",
    data: { instagramAccountId: "ig_456", messageId: "mid_q", messageText: "LINK", senderId: "u1", ...data },
    id: "j",
    attemptsMade: 0,
  });
  const followUp = (data: Record<string, unknown> = {}) => ({
    name: "process-followup",
    data: { instagramAccountId: "ig_456", userId: "u1", automationId: "auto_789", step: 0, sentAfter: new Date(Date.now() - 3600_000).toISOString(), ...data },
    id: "f",
    attemptsMade: 0,
  });

  beforeEach(() => {
    mockPrisma.automation.findMany.mockResolvedValue([flow]);
    mockPrisma.automation.findFirst.mockResolvedValue(flow);
    mockGetLastInbound.mockResolvedValue(new Date(Date.now() - 2 * 3600_000));
  });

  it("sends the quick-reply question after the link and schedules the first follow-up", async () => {
    await getProcessor()(dm());
    expect(mockSendDirectMessageWithLinkButton).toHaveBeenCalled();
    expect(mockSendQuickReplies).toHaveBeenCalledWith(
      "decrypted_token", "ig_456", "u1", "Want the advanced version?", [{ title: "Yes please", payload: "qr:auto_789:0" }]
    );
    expect(mockQueueAdd).toHaveBeenCalledWith(
      "process-followup",
      expect.objectContaining({ step: 0 }),
      expect.objectContaining({ delay: 30 * 60_000 })
    );
  });

  it("answers a quick-reply tap with its reply and does not keyword-match it", async () => {
    await getProcessor()(dm({ messageText: "Yes please", quickReplyPayload: "qr:auto_789:0" }));
    expect(mockSendDirectMessage).toHaveBeenCalledWith("decrypted_token", "ig_456", "u1", "Here's the advanced one.");
    expect(mockPrisma.automation.findMany).not.toHaveBeenCalled();
  });

  it("sends a follow-up and schedules the next step", async () => {
    await getProcessor()(followUp());
    expect(mockSendDirectMessage).toHaveBeenCalledWith("decrypted_token", "ig_456", "u1", "Did it help?");
    expect(mockQueueAdd).toHaveBeenCalledWith(
      "process-followup",
      expect.objectContaining({ step: 1 }),
      expect.objectContaining({ delay: 60 * 60_000 })
    );
  });

  it("stops the sequence when they wrote back", async () => {
    mockGetLastInbound.mockResolvedValue(new Date());
    await getProcessor()(followUp());
    expect(mockSendDirectMessage).not.toHaveBeenCalled();
  });

  it("never sends a follow-up once the 24-hour window has closed", async () => {
    mockGetLastInbound.mockResolvedValue(new Date(Date.now() - 25 * 3600_000));
    await getProcessor()(followUp({ sentAfter: new Date(Date.now() - 26 * 3600_000).toISOString() }));
    expect(mockSendDirectMessage).not.toHaveBeenCalled();
  });

  it("asks for an email instead of sending the link when the campaign captures leads", async () => {
    mockPrisma.automation.findMany.mockResolvedValue([{ ...flow, leadCaptureEnabled: true }]);
    await getProcessor()(dm());
    expect(mockSendDirectMessage).toHaveBeenCalledWith("decrypted_token", "ig_456", "u1", expect.stringContaining("email"));
    expect(mockSendDirectMessageWithLinkButton).not.toHaveBeenCalled();
    expect(mockSetAwaitingLead).toHaveBeenCalledWith("ig_account_row_1", "u1", "auto_789");
  });

  it("stores a valid email, sends the link in the DM and by email", async () => {
    mockGetAwaitingLead.mockResolvedValueOnce({ automationId: "auto_789", attempts: 0, since: new Date() });
    mockPrisma.automation.findFirst.mockResolvedValue({ ...flow, leadCaptureEnabled: true });
    await getProcessor()(dm({ messageText: "sure, it's Sam@Example.com" }));
    expect(mockPrisma.lead.upsert).toHaveBeenCalledWith(
      expect.objectContaining({ create: expect.objectContaining({ value: "sam@example.com", kind: "email" }) })
    );
    expect(mockSendDirectMessageWithLinkButton).toHaveBeenCalled();
    expect(mockSendLeadEmail).toHaveBeenCalledWith(
      expect.objectContaining({ to: "sam@example.com", fromName: "Brand", color: "#ff0000" })
    );
    expect(mockPrisma.automation.findMany).not.toHaveBeenCalled();
  });

  it("asks again once for an invalid answer, then sends the link anyway", async () => {
    mockPrisma.automation.findFirst.mockResolvedValue({ ...flow, leadCaptureEnabled: true });
    mockGetAwaitingLead.mockResolvedValueOnce({ automationId: "auto_789", attempts: 0, since: new Date() });
    await getProcessor()(dm({ messageText: "no thanks" }));
    expect(mockSendDirectMessageWithLinkButton).not.toHaveBeenCalled();
    expect(mockSetAwaitingLead).toHaveBeenCalledWith("ig_account_row_1", "u1", "auto_789", 1);

    mockGetAwaitingLead.mockResolvedValueOnce({ automationId: "auto_789", attempts: 1, since: new Date() });
    await getProcessor()(dm({ messageText: "still no" }));
    expect(mockSendDirectMessageWithLinkButton).toHaveBeenCalled();
    expect(mockPrisma.lead.upsert).not.toHaveBeenCalled();
  });
});

describe("DM Worker — files (images, video, audio, PDF)", () => {
  const pdf = { type: "file", url: "https://or.test/m/tok/sheet.pdf", name: "sheet.pdf" };
  const img = { type: "image", url: "https://or.test/m/tok2/a.png" };
  const postback = (payload: string) =>
    createMockPostbackJob({ instagramAccountId: "ig_456", userId: "commenter_999", payload });

  it("puts a files button on a comment's private reply, since it can carry text only", async () => {
    mockPrisma.automation.findMany.mockResolvedValue([
      { ...mockAutomation, dmAttachments: [pdf], attachmentButtonLabel: "Send the PDF" },
    ]);
    await getProcessor()(createMockJob());
    expect(mockSendPrivateReply).not.toHaveBeenCalled();
    expect(mockSendPrivateReplyWithButton).toHaveBeenCalledWith(
      "decrypted_token", "ig_456", "comment_555", expect.stringContaining("Here is the link"), "Send the PDF", "files:auto_789"
    );
    expect(mockSendAttachment).not.toHaveBeenCalled();
  });

  it("keeps the link buttons and adds the files button as the last of three", async () => {
    mockPrisma.automation.findMany.mockResolvedValue([
      {
        ...mockAutomation,
        dmAttachments: [pdf],
        trackedLinks: [
          { slug: "a", label: "One", destinationUrl: "https://x.test/1" },
          { slug: "b", label: "Two", destinationUrl: "https://x.test/2" },
          { slug: "c", label: "Three", destinationUrl: "https://x.test/3" },
        ],
      },
    ]);
    await getProcessor()(createMockJob());
    const buttons = mockSendPrivateReplyWithLinkButton.mock.calls[0][4];
    expect(buttons).toHaveLength(3);
    expect(buttons[2]).toEqual({ title: "Send it here", payload: "files:auto_789" });
  });

  it("sends the files when the button is tapped", async () => {
    mockPrisma.automation.findFirst.mockResolvedValue({ ...mockAutomation, dmAttachments: [pdf, img] });
    await getProcessor()(postback("files:auto_789"));
    expect(mockSendAttachment).toHaveBeenCalledWith("decrypted_token", "ig_456", "commenter_999", pdf);
    expect(mockSendAttachment).toHaveBeenCalledWith("decrypted_token", "ig_456", "commenter_999", img);
    expect(mockPrisma.dmLog.upsert).toHaveBeenCalledWith(
      expect.objectContaining({ create: expect.objectContaining({ status: "SENT", commentId: "files:commenter_999" }) })
    );
  });

  it("does not send files from a read fallback, which has no open window", async () => {
    mockPrisma.automation.findFirst.mockResolvedValue({ ...mockAutomation, dmAttachments: [pdf] });
    await getProcessor()(
      createMockPostbackJob({ instagramAccountId: "ig_456", userId: "commenter_999", payload: "files:auto_789", fallback: true })
    );
    expect(mockSendAttachment).not.toHaveBeenCalled();
  });

  it("sends the opening DM's files and the link's files after the opening button tap", async () => {
    mockPrisma.automation.findFirst.mockResolvedValue({
      ...mockAutomation,
      openingDmAttachments: [img],
      dmAttachments: [pdf],
    });
    await getProcessor()(postback("reveal:auto_789"));
    expect(mockSendAttachment.mock.calls.map((c) => c[3])).toEqual([img, pdf]);
    expect(mockSendDirectMessage).toHaveBeenCalled();
  });

  it("sends files straight away in a DM, where the conversation is already open", async () => {
    mockPrisma.automation.findMany.mockResolvedValue([{ ...mockAutomation, dmTriggerEnabled: true, dmAttachments: [pdf] }]);
    await getProcessor()({
      name: "process-message",
      data: { instagramAccountId: "ig_456", messageId: "mid_f", messageText: "LINK", senderId: "u1" },
      id: "j",
      attemptsMade: 0,
    });
    expect(mockSendAttachment).toHaveBeenCalledWith("decrypted_token", "ig_456", "u1", pdf);
  });

  it("sends a follow-up step's files after its text", async () => {
    mockGetLastInbound.mockResolvedValue(new Date(Date.now() - 2 * 3600_000));
    mockPrisma.automation.findFirst.mockResolvedValue({
      ...mockAutomation,
      followUpEnabled: true,
      followUpMessage: "Did it help?",
      followUpAttachments: [img],
      followUpSteps: [{ delayMinutes: 5, message: "Here's the next one", attachments: [pdf] }],
      followUpStopOnReply: true,
    });
    const job = (step: number) => ({
      name: "process-followup",
      data: { instagramAccountId: "ig_456", userId: "u1", automationId: "auto_789", step, sentAfter: new Date(Date.now() - 3600_000).toISOString() },
      id: "f",
      attemptsMade: 0,
    });
    await getProcessor()(job(0));
    await getProcessor()(job(1));
    expect(mockSendAttachment.mock.calls.map((c) => c[3])).toEqual([img, pdf]);
  });

  it("a file that fails does not fail the message that already went", async () => {
    mockSendAttachment.mockRejectedValueOnce(new Error("bad url"));
    mockPrisma.automation.findFirst.mockResolvedValue({ ...mockAutomation, dmAttachments: [pdf, img] });
    await expect(getProcessor()(postback("reveal:auto_789"))).resolves.toBeUndefined();
    expect(mockSendAttachment).toHaveBeenCalledTimes(2);
  });
});

describe("DM Worker — ManyChat parity: triggers, A/B, tags, cards, menu", () => {
  const dmJob = (data: Record<string, unknown>) => ({
    name: "process-message",
    data: { instagramAccountId: "ig_456", messageId: "mid_p", messageText: "", senderId: "u1", ...data },
    id: "j",
    attemptsMade: 0,
  });

  it("looks only at Live campaigns for a Live comment", async () => {
    mockPrisma.automation.findMany.mockResolvedValue([]);
    await getProcessor()(createMockJob({ ...mockJobData, live: true }));
    const where = mockPrisma.automation.findMany.mock.calls[0][0].where;
    expect(where.liveCommentsEnabled).toBe(true);
    expect(where.OR).toBeUndefined();
  });

  it("an ig.me ref link fires the campaign with that link name, without keywords", async () => {
    mockPrisma.automation.findMany.mockResolvedValue([{ ...mockAutomation, refKey: "fridge" }]);
    mockMatchKeywords.mockReturnValue({ matched: false, matchedKeyword: null });
    await getProcessor()(dmJob({ kind: "referral", ref: "fridge" }));
    expect(mockPrisma.automation.findMany.mock.calls[0][0].where.refKey).toBe("fridge");
    expect(mockSendDirectMessage).toHaveBeenCalled();
  });

  it("an ad message matches ad campaigns, and falls back to keyword DMs when none", async () => {
    mockPrisma.automation.findMany.mockResolvedValueOnce([]).mockResolvedValueOnce([
      { ...mockAutomation, dmTriggerEnabled: true },
    ]);
    await getProcessor()(dmJob({ kind: "ad", adId: "123456789", messageText: "LINK" }));
    const first = mockPrisma.automation.findMany.mock.calls[0][0].where;
    expect(first.OR).toEqual(
      expect.arrayContaining([{ adTriggerEnabled: true, adIds: { has: "123456789" } }])
    );
    expect(mockPrisma.automation.findMany.mock.calls[1][0].where.dmTriggerEnabled).toBe(true);
    expect(mockSendDirectMessage).toHaveBeenCalled();
  });

  it("picks A/B versions evenly and logs which one went", async () => {
    const a = { dmMessage: "main", dmMessageVariants: ["two", " ", "three"] };
    expect(pickVariant(a, () => 0).automation.dmMessage).toBe("main");
    expect(pickVariant(a, () => 0.5)).toMatchObject({ variant: 1, automation: { dmMessage: "two" } });
    expect(pickVariant(a, () => 0.99)).toMatchObject({ variant: 2, automation: { dmMessage: "three" } });
    expect(pickVariant({ dmMessage: "only" }, () => 0.99).variant).toBe(0);

    mockPrisma.automation.findMany.mockResolvedValue([{ ...mockAutomation, dmMessageVariants: ["Version B {username}"] }]);
    const spy = vi.spyOn(Math, "random").mockReturnValue(0.9);
    await getProcessor()(createMockJob());
    spy.mockRestore();
    expect(mockSendPrivateReply).toHaveBeenCalledWith("decrypted_token", "ig_456", "comment_555", expect.stringContaining("Version B"));
    expect(mockPrisma.dmLog.update).toHaveBeenCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ status: "SENT", variant: 1 }) })
    );
  });

  it("sends the free DM with claims left while the window is open, the paid one once the cap is hit", async () => {
    const free = {
      ...mockAutomation,
      dmMessage: "Free guide, {{left}} left: https://example.com",
      freeClaimsCap: 3,
      paidDmMessage: "It is paid now: https://pay.example.com code COMMENT20",
    };
    mockPrisma.automation.findMany.mockResolvedValue([free]);
    mockPrisma.dmLog.count.mockResolvedValue(1);
    await getProcessor()(createMockJob());
    expect(mockSendPrivateReply).toHaveBeenLastCalledWith("decrypted_token", "ig_456", "comment_555", expect.stringContaining("Free guide, 2 left"));
    expect(mockPrisma.dmLog.count).toHaveBeenCalledWith({ where: { automationId: "auto_789", status: "SENT" } });

    mockPrisma.dmLog.count.mockResolvedValue(3);
    await getProcessor()(createMockJob());
    expect(mockSendPrivateReply).toHaveBeenLastCalledWith("decrypted_token", "ig_456", "comment_555", expect.stringContaining("It is paid now"));
    mockPrisma.dmLog.count.mockResolvedValue(0);
  });

  it("tags the person once the DM went", async () => {
    mockPrisma.automation.findMany.mockResolvedValue([{ ...mockAutomation, name: "Fridge", addTags: ["fridge"] }]);
    await getProcessor()(createMockJob());
    expect(mockTagContact).toHaveBeenCalledWith("ig_account_row_1", "commenter_999", ["fridge"], undefined, []);
  });

  it("sends cards after the link in an open conversation", async () => {
    const cards = [{ title: "The sheet", imageUrl: "https://x.test/a.png", url: "https://x.test" }];
    mockPrisma.automation.findFirst.mockResolvedValue({ ...mockAutomation, dmCards: cards });
    await getProcessor()(createMockPostbackJob());
    expect(mockSendCards).toHaveBeenCalledWith("decrypted_token", "ig_456", "commenter_999", cards);
  });

  it("answers a DM menu tap with its saved answer", async () => {
    mockPrisma.instagramAccount.findUnique.mockResolvedValue({
      accessToken: "enc",
      persistentMenu: [{ title: "Prices", answer: "From $5." }],
    });
    await getProcessor()(
      createMockPostbackJob({ instagramAccountId: "ig_456", userId: "u1", payload: "menu:0" })
    );
    expect(mockSendDirectMessage).toHaveBeenCalledWith("decrypted_token", "ig_456", "u1", "From $5.");
  });
});

describe("DM Worker — remove tags, start another campaign, default reply", () => {
  it("adds and removes tags together", async () => {
    mockPrisma.automation.findMany.mockResolvedValue([{ ...mockAutomation, addTags: ["warm"], removeTags: ["cold"] }]);
    await getProcessor()(createMockJob());
    expect(mockTagContact).toHaveBeenCalledWith("ig_account_row_1", "commenter_999", ["warm"], undefined, ["cold"]);
  });

  it("a quick-reply button can start another campaign of the same account", async () => {
    const first = { ...mockAutomation, quickReplies: [{ title: "More", reply: "Sure!", campaignId: "auto_next" }] };
    const next = { ...mockAutomation, id: "auto_next", dmMessage: "Here is the next one" };
    mockPrisma.automation.findFirst.mockResolvedValueOnce(first).mockResolvedValueOnce(next);
    await getProcessor()({
      name: "process-message",
      data: { instagramAccountId: "ig_456", messageId: "m_q", messageText: "More", senderId: "u1", quickReplyPayload: "qr:auto_789:0" },
      id: "j",
      attemptsMade: 0,
    });
    expect(mockPrisma.automation.findFirst.mock.calls[1][0].where).toMatchObject({ id: "auto_next", instagramAccountId: "ig_account_row_1" });
    expect(mockSendDirectMessage).toHaveBeenCalledWith("decrypted_token", "ig_456", "u1", "Sure!");
    expect(mockSendDirectMessage).toHaveBeenCalledWith("decrypted_token", "ig_456", "u1", "Here is the next one");
  });

  it("sends the default reply to someone known when nothing matched, once a day", async () => {
    const msg = { name: "process-message", data: { instagramAccountId: "ig_456", messageId: "m_d", messageText: "hello?", senderId: "u1" }, id: "j", attemptsMade: 0 };
    mockMatchKeywords.mockReturnValue({ matched: false, matchedKeyword: null });
    mockPrisma.automation.findMany.mockResolvedValue([{ ...mockAutomation, dmTriggerEnabled: true }]);
    mockPrisma.instagramAccount.findUnique.mockResolvedValue({ id: "ig_account_row_1", accessToken: "enc", defaultReplyMessage: "Back soon!" });
    await getProcessor()(msg);
    expect(mockSendDirectMessage).toHaveBeenCalledWith("decrypted_token", "ig_456", "u1", "Back soon!");
    expect(mockPrisma.contact.update).toHaveBeenCalled();

    mockSendDirectMessage.mockClear();
    mockPrisma.contact.findUnique.mockResolvedValueOnce({ lastDefaultReplyAt: new Date() });
    await getProcessor()(msg);
    expect(mockSendDirectMessage).not.toHaveBeenCalled();
  });
});

describe("DM Worker — smart public replies", () => {
  const withReply = {
    ...mockAutomation,
    publicReplyEnabled: true,
    publicReplyMessages: ["Sent! Check your DMs", "In your inbox now"],
    instagramAccount: { ...mockAutomation.instagramAccount, brandVoice: "calm" },
  };

  it("posts the model's reply and stores it so the post never gets it twice", async () => {
    mockPrisma.automation.findMany.mockResolvedValue([{ ...withReply, smartPublicReplyEnabled: true }]);
    mockPrisma.dmLog.findMany.mockResolvedValueOnce([{ publicReplyText: "Sent! Check your DMs" }]);
    mockWritePublicReply.mockResolvedValueOnce("Sam, the fridge sheet is in your DMs.");
    await getProcessor()(createMockJob());
    expect(mockWritePublicReply).toHaveBeenCalledWith(
      expect.objectContaining({ post: { caption: "The fridge sheet" }, used: ["Sent! Check your DMs"], username: "commenter_user" })
    );
    expect(mockSendCommentReply).toHaveBeenCalledWith("decrypted_token", "comment_555", "Sam, the fridge sheet is in your DMs.");
    expect(mockPrisma.dmLog.update).toHaveBeenCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ publicReplyText: "Sam, the fridge sheet is in your DMs." }) })
    );
  });

  it("falls back to an unused rotation message when the model gives nothing", async () => {
    mockPrisma.automation.findMany.mockResolvedValue([{ ...withReply, smartPublicReplyEnabled: true }]);
    mockPrisma.dmLog.findMany.mockResolvedValueOnce([{ publicReplyText: "Sent! Check your DMs" }]);
    mockWritePublicReply.mockResolvedValueOnce(null);
    await getProcessor()(createMockJob());
    expect(mockSendCommentReply).toHaveBeenCalledWith("decrypted_token", "comment_555", "In your inbox now");
  });
});

describe("DM Worker — posts the owner answers by hand", () => {
  it("never answers a comment on an excluded post", async () => {
    mockPrisma.instagramAccount.findUnique.mockResolvedValue({ accessToken: "enc", excludedPostCodes: ["Df7rN5HI2Ii"], workspaceId: "workspace_123" });
    mockPrisma.automation.findMany.mockResolvedValue([{ ...mockAutomation, matchAnyPost: true }]);
    await getProcessor()(createMockJob());
    expect(mockPrisma.automation.findMany).not.toHaveBeenCalled();
    expect(mockSendPrivateReply).not.toHaveBeenCalled();
  });
  it("answers on other posts as usual", async () => {
    mockPrisma.instagramAccount.findUnique.mockResolvedValue({ accessToken: "enc", excludedPostCodes: ["OtherCode1"], workspaceId: "workspace_123" });
    await getProcessor()(createMockJob());
    expect(mockSendPrivateReply).toHaveBeenCalled();
  });
});

describe("DM Worker — account-wide engagement and the 429 queue", () => {
  const engagement = { ...mockAutomation, id: "auto_engage", keywords: [], smartRepliesEnabled: true, matchAnyPost: true, smartApprovalFirstN: 0 };

  it("stays quiet on a comment a keyword campaign already answered", async () => {
    mockPrisma.automation.findMany.mockResolvedValue([engagement, mockAutomation]);
    await getProcessor()(createMockJob());
    expect(mockDecideSmartReply).not.toHaveBeenCalled();
    expect(mockSendPrivateReply).toHaveBeenCalledTimes(1);
  });

  it("queues a non-keyword comment for 15 minutes when every Gemini key is out", async () => {
    mockPrisma.automation.findMany.mockResolvedValue([engagement]);
    mockMatchKeywords.mockReturnValue({ matched: false, matchedKeyword: null });
    mockPrisma.smartReply.findMany.mockResolvedValue([]);
    mockDecideSmartReply.mockResolvedValue({
      category: "chat", ignore: true, sendResource: false, publicReply: null, dmOpener: null,
      source: "fallback", note: "model unavailable: No Gemini key answered (last status 429)", matchedKeyword: null, provider: null,
    });
    await getProcessor()({ ...createMockJob({ ...mockJobData, commentText: "this is literally me every wednesday" }), timestamp: Date.now() } as never);
    expect(mockQueueAdd).toHaveBeenCalledWith(
      "process-comment",
      expect.objectContaining({ smartRetry: 1, firstSeenAt: expect.any(String) }),
      expect.objectContaining({ delay: 15 * 60_000, jobId: "comment_retry_comment_555_1" })
    );
    expect(mockPrisma.smartReply.upsert).not.toHaveBeenCalled();
    expect(mockSendCommentReply).not.toHaveBeenCalled();
  });

  it("gives up once the comment is about 6 hours old", async () => {
    mockPrisma.automation.findMany.mockResolvedValue([engagement]);
    mockMatchKeywords.mockReturnValue({ matched: false, matchedKeyword: null });
    mockPrisma.smartReply.findMany.mockResolvedValue([]);
    mockDecideSmartReply.mockResolvedValue({
      category: "chat", ignore: true, sendResource: false, publicReply: null, dmOpener: null,
      source: "fallback", note: "model unavailable: 429", matchedKeyword: null, provider: null,
    });
    await getProcessor()(createMockJob({ ...mockJobData, firstSeenAt: new Date(Date.now() - 6 * 3600_000).toISOString() }));
    expect(mockQueueAdd).not.toHaveBeenCalled();
  });
});
