import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

// Everything the route touches records into one ordered log, so the test pins
// what it does and in which order.
const { log, state, parsers } = vi.hoisted(() => ({
  log: [] as unknown[][],
  state: {
    signatureOk: true,
    accounts: {} as Record<string, { workspaceId: string }>,
    openingLogs: [] as { automation: { id: string } }[],
    failQueueOn: null as string | null,
  },
  parsers: {
    comments: [] as unknown[],
    postbacks: [] as unknown[],
    messages: [] as unknown[],
    reads: [] as unknown[],
    touches: [] as unknown[],
  },
}));

vi.mock("@/lib/db/client", () => ({
  prisma: {
    operationalEvent: {
      create: vi.fn(async (args: unknown) => {
        log.push(["operationalEvent.create", args]);
        return {};
      }),
    },
    webhookEvent: {
      create: vi.fn(async (args: unknown) => {
        log.push(["webhookEvent.create", args]);
        return { id: "we1" };
      }),
      update: vi.fn(async (args: { data: { processedAt?: unknown } }) => {
        const { processedAt, ...data } = args.data;
        log.push(["webhookEvent.update", { ...args, data: { ...data, ...(processedAt ? { processedAt: processedAt instanceof Date } : {}) } }]);
        return {};
      }),
    },
    instagramAccount: {
      findUnique: vi.fn(async (args: { where: { instagramId: string } }) => {
        log.push(["instagramAccount.findUnique", args]);
        return state.accounts[args.where.instagramId] ?? null;
      }),
    },
    dmLog: {
      findMany: vi.fn(async (args: unknown) => {
        log.push(["dmLog.findMany", args]);
        return state.openingLogs;
      }),
    },
  },
}));

vi.mock("@/lib/queue/client", () => ({
  POSTBACK_JOB_NAME: "process-postback",
  MESSAGE_JOB_NAME: "process-message",
  TOUCH_JOB_NAME: "record-touch",
  getDMQueue: () => ({
    add: vi.fn(async (name: string, data: unknown, opts: unknown) => {
      log.push(["queue.add", name, data, opts]);
      if (state.failQueueOn === name) throw new Error("redis down");
      return {};
    }),
  }),
}));

vi.mock("@/lib/meta/webhook", () => ({
  verifyWebhookSignature: vi.fn((body: string, signature: string | null) => {
    log.push(["verify", body.length, signature]);
    return state.signatureOk;
  }),
  parseCommentEvents: () => parsers.comments,
  parsePostbackEvents: () => parsers.postbacks,
  parseMessageEvents: () => parsers.messages,
  parseReadEvents: () => parsers.reads,
  parseTouchEvents: () => parsers.touches,
}));

import { GET, POST } from "../app/api/webhook/route";

function post(body: string, signature: string | null = "sha256=abc") {
  return POST(
    new NextRequest("https://sn.test/api/webhook", {
      method: "POST",
      body,
      headers: signature ? { "x-hub-signature-256": signature } : {},
    })
  );
}

beforeEach(() => {
  log.length = 0;
  state.signatureOk = true;
  state.accounts = {};
  state.openingLogs = [];
  state.failQueueOn = null;
  parsers.comments = [];
  parsers.postbacks = [];
  parsers.messages = [];
  parsers.reads = [];
  parsers.touches = [];
  vi.stubEnv("WEBHOOK_VERIFY_TOKEN", "verify-me");
});

describe("webhook verification (GET)", () => {
  it("echoes the challenge for a subscribe with our token", async () => {
    const res = await GET(new NextRequest("https://sn.test/api/webhook?hub.mode=subscribe&hub.verify_token=verify-me&hub.challenge=12345"));
    expect(res.status).toBe(200);
    expect(await res.text()).toBe("12345");
  });

  it("refuses a wrong token or mode", async () => {
    for (const query of ["hub.mode=subscribe&hub.verify_token=nope&hub.challenge=1", "hub.mode=unsubscribe&hub.verify_token=verify-me&hub.challenge=1", ""]) {
      const res = await GET(new NextRequest(`https://sn.test/api/webhook?${query}`));
      expect(res.status).toBe(403);
      expect(await res.json()).toEqual({ success: false, error: "Verification failed" });
    }
  });

  it("refuses an empty verify token even when the setting is empty", async () => {
    vi.stubEnv("WEBHOOK_VERIFY_TOKEN", "");
    const res = await GET(new NextRequest("https://sn.test/api/webhook?hub.mode=subscribe&hub.verify_token=&hub.challenge=1"));
    expect(res.status).toBe(403);
  });

  it("refuses everything when no verify token is configured", async () => {
    vi.stubEnv("WEBHOOK_VERIFY_TOKEN", undefined);
    const res = await GET(new NextRequest("https://sn.test/api/webhook?hub.mode=subscribe&hub.challenge=1"));
    expect(res.status).toBe(403);
  });
});

describe("webhook delivery (POST)", () => {
  it("records a bad signature and answers 401", async () => {
    state.signatureOk = false;
    const body = "x".repeat(300);
    const res = await post(body, null);
    expect(res.status).toBe(401);
    expect(await res.json()).toEqual({ success: false, error: "Invalid signature" });
    expect(log).toEqual([
      ["verify", 300, null],
      [
        "operationalEvent.create",
        {
          data: {
            source: "SYSTEM",
            level: "WARNING",
            message: "Webhook signature verification failed",
            payload: { hadSignatureHeader: false, bodyLength: 300, bodyPreview: "x".repeat(200) },
          },
        },
      ],
    ]);
  });

  it("still answers 401 when recording the bad signature fails", async () => {
    state.signatureOk = false;
    const { prisma } = await import("@/lib/db/client");
    vi.mocked(prisma.operationalEvent.create).mockRejectedValueOnce(new Error("db down"));
    const res = await post("{}", "sha256=bad");
    expect(res.status).toBe(401);
  });

  it("answers 400 to a body that is not JSON, storing nothing", async () => {
    const res = await post("{not json");
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ success: false, error: "Invalid JSON" });
    expect(log.map((e) => e[0])).toEqual(["verify"]);
  });

  it("stores the event with its object, or null when it has none", async () => {
    await post(JSON.stringify({ object: "instagram", entry: [] }));
    await post(JSON.stringify([1, 2]));
    await post(JSON.stringify({ object: 7 }));
    await post("null");
    const creates = log.filter((e) => e[0] === "webhookEvent.create").map((e) => e[1]);
    expect(creates).toEqual([
      { data: { object: "instagram", payload: { object: "instagram", entry: [] }, status: "PENDING" } },
      { data: { object: null, payload: [1, 2], status: "PENDING" } },
      { data: { object: "7", payload: { object: 7 }, status: "PENDING" } },
      { data: { object: null, payload: null, status: "PENDING" } },
    ]);
  });

  it("queues every kind of event and marks the delivery processed", async () => {
    state.accounts = { ig1: { workspaceId: "ws1" } };
    parsers.comments = [
      { instagramAccountId: "ig1", commentId: "c1", commentText: "fridge", commenterId: "u1", commenterName: "ann", mediaId: "m1", originalMediaId: "m0", live: true },
      { instagramAccountId: "ig9", commentId: "c2", commentText: "hi", commenterId: "u2", mediaId: "m2" },
    ];
    parsers.postbacks = [
      { instagramAccountId: "ig1", userId: "u1", payload: "reveal:a1", mid: "mid:1:2" },
      { instagramAccountId: "ig1", userId: "u3", payload: "reveal:a2" },
    ];
    parsers.messages = [
      { instagramAccountId: "ig1", messageId: "aWdfZ:2/+x", messageText: "price", senderId: "u4", kind: "dm", quickReplyPayload: "Q", ref: "R", adId: "AD" },
      { instagramAccountId: "ig9", messageId: "m2", messageText: "", senderId: "u5", kind: "story_mention" },
    ];
    parsers.reads = [
      { instagramAccountId: "ig1", userId: "u6", watermark: 1 },
      { instagramAccountId: "ig1", userId: "u7", watermark: 2 },
    ];
    state.openingLogs = [{ automation: { id: "a1" } }, { automation: { id: "a1" } }, { automation: { id: "a2" } }];
    const res = await post(JSON.stringify({ object: "instagram" }));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ success: true });
    expect(log).toMatchSnapshot();
  });

  it("queues what is only recorded a little later, once per message", async () => {
    parsers.touches = [{ instagramAccountId: "ig1", kind: "sent", id: "m/1", text: "see you", personIgsid: "u1", at: 1 }];
    await post(JSON.stringify({ object: "instagram" }));
    expect(log.filter((e) => e[0] === "queue.add")).toEqual([["queue.add", "record-touch", parsers.touches[0], { delay: 30_000, jobId: `touch_sent_ig1_${Buffer.from("m/1").toString("base64url")}` }]]);
  });

  it("marks the delivery failed and answers 500 when queueing throws", async () => {
    parsers.comments = [{ instagramAccountId: "ig1", commentId: "c1", commentText: "x", commenterId: "u1", mediaId: "m1" }];
    state.failQueueOn = "process-comment";
    const res = await post(JSON.stringify({ object: "instagram" }));
    expect(res.status).toBe(500);
    expect(await res.json()).toEqual({ success: false, error: "Webhook processing failed" });
    expect(log.at(-1)).toEqual([
      "webhookEvent.update",
      { where: { id: "we1" }, data: { status: "FAILED", errorMessage: "redis down", processedAt: true } },
    ]);
  });

  it("files the delivery under its workspace before queueing, even when queueing then fails", async () => {
    state.accounts = { ig1: { workspaceId: "ws1" }, ig2: { workspaceId: "ws2" } };
    parsers.comments = [
      { instagramAccountId: "ig1", commentId: "c1", commentText: "x", commenterId: "u1", mediaId: "m1" },
      { instagramAccountId: "ig1", commentId: "c2", commentText: "y", commenterId: "u2", mediaId: "m1" },
    ];
    parsers.messages = [{ instagramAccountId: "ig2", messageId: "m9", messageText: "hi", senderId: "u3", kind: "dm" }];
    state.failQueueOn = "process-comment";
    await post(JSON.stringify({ object: "instagram" }));
    expect(log.filter((e) => e[0] === "instagramAccount.findUnique")).toHaveLength(2);
    expect(log.filter((e) => e[0] === "webhookEvent.update").map((e) => (e[1] as { data: object }).data)).toEqual([
      { workspaceId: "ws2" },
      { status: "FAILED", errorMessage: "redis down", processedAt: true },
    ]);
  });

  it("leaves the delivery unfiled when no account is ours", async () => {
    parsers.comments = [{ instagramAccountId: "ig-unknown", commentId: "c1", commentText: "x", commenterId: "u1", mediaId: "m1" }];
    await post(JSON.stringify({ object: "instagram" }));
    expect(log.map((e) => e[0])).toEqual(["verify", "webhookEvent.create", "instagramAccount.findUnique", "queue.add", "webhookEvent.update"]);
  });

  it("acknowledges a delivery with nothing in it", async () => {
    const res = await post(JSON.stringify({ object: "instagram", entry: [] }));
    expect(res.status).toBe(200);
    expect(log.map((e) => e[0])).toEqual(["verify", "webhookEvent.create", "webhookEvent.update"]);
  });
});
