/**
 * Comment reconciliation — the sweep itself.
 *
 * Pins which media are swept, which comments are enqueued (keyword match, not
 * the account's own, not already answered by the owner, not already handled in
 * the DmLog), the order and per-sweep cap, the job payload, and what gets
 * recorded as an operational event.
 */

import { beforeEach, describe, expect, it, vi } from "vitest";

const { db, queueAdd, getUserMedia, getRecentMediaComments, decryptToken, MetaApiError } = vi.hoisted(() => {
  class MetaApiError extends Error {
    constructor(public code: number, message: string) {
      super(message);
    }
  }
  return {
    db: {
      automation: { findMany: vi.fn(), update: vi.fn() },
      dmLog: { findMany: vi.fn() },
      smartReply: { findMany: vi.fn() },
      contact: { findMany: vi.fn() },
      operationalEvent: { create: vi.fn() },
      $queryRaw: vi.fn(),
    },
    queueAdd: vi.fn(),
    getUserMedia: vi.fn(),
    getRecentMediaComments: vi.fn(),
    decryptToken: vi.fn(),
    MetaApiError,
  };
});

vi.mock("@/lib/db/client", () => ({ prisma: db }));
vi.mock("@/lib/queue/client", () => ({ getDMQueue: () => ({ add: queueAdd }) }));
vi.mock("@/lib/meta/oauth", () => ({ decryptToken }));
vi.mock("@/lib/meta/client", () => ({ getUserMedia, getRecentMediaComments, MetaApiError }));

import { reconcileComments } from "../lib/polling/comment-reconciler";

const ME = "ig_me";
const account = { id: "acc_1", instagramId: ME, username: "me", accessToken: "enc", excludedPostCodes: [] as string[] };

function campaign(extra: object = {}) {
  return {
    id: "auto_1",
    name: "Guide",
    postId: "post_1",
    matchAnyPost: false,
    matchAnyWord: false,
    keywords: ["guide"],
    wholeWordMatch: true,
    publicReplyEnabled: false,
    rewindPending: false,
    sweepFrom: new Date("2026-11-01T00:00:00Z"),
    smartRepliesEnabled: false,
    smartApprovalFirstN: 0,
    workspaceId: "ws_1",
    instagramAccount: account,
    ...extra,
  };
}

let seq = 0;
function comment(text: string, extra: object = {}) {
  seq += 1;
  return {
    id: `c${seq}`,
    text,
    from: { id: `user${seq}`, username: `u${seq}` },
    timestamp: new Date(Date.UTC(2026, 11, 1, 0, seq)).toISOString(),
    ...extra,
  };
}

const events = () => db.operationalEvent.create.mock.calls.map((c) => c[0].data);

beforeEach(() => {
  seq = 0;
  for (const f of [db.automation.findMany, db.automation.update, db.dmLog.findMany, db.smartReply.findMany, db.contact.findMany, db.operationalEvent.create, db.$queryRaw, queueAdd, getUserMedia, getRecentMediaComments, decryptToken]) {
    f.mockReset();
  }
  decryptToken.mockReturnValue("token");
  db.$queryRaw.mockResolvedValue([]);
  db.dmLog.findMany.mockResolvedValue([]);
  db.smartReply.findMany.mockResolvedValue([]);
  db.contact.findMany.mockResolvedValue([]);
  db.operationalEvent.create.mockResolvedValue({});
  getRecentMediaComments.mockResolvedValue([]);
});

describe("reconcileComments", () => {
  it("loads every active campaign with what the sweep needs", async () => {
    db.automation.findMany.mockResolvedValue([]);
    await reconcileComments();
    expect(db.automation.findMany).toHaveBeenCalledWith({
      where: { isActive: true },
      select: {
        id: true,
        name: true,
        postId: true,
        matchAnyPost: true,
        matchAnyWord: true,
        keywords: true,
        wholeWordMatch: true,
        publicReplyEnabled: true,
        rewindPending: true,
        sweepFrom: true,
        smartRepliesEnabled: true,
        smartApprovalFirstN: true,
        workspaceId: true,
        instagramAccount: { select: { id: true, instagramId: true, username: true, accessToken: true, excludedPostCodes: true } },
      },
    });
  });

  it("looks back 72 hours by default", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-10T00:00:00Z"));
    try {
      db.automation.findMany.mockResolvedValue([campaign()]);
      await reconcileComments();
      expect(getRecentMediaComments).toHaveBeenCalledWith("token", "post_1", Date.parse("2026-12-07T00:00:00Z"));
    } finally {
      vi.useRealTimers();
    }
  });

  it("reads back 156 hours while a rewind is pending, and clears it after a clean sweep", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-10T00:00:00Z"));
    try {
      db.automation.findMany.mockResolvedValue([campaign({ rewindPending: true })]);
      getRecentMediaComments.mockResolvedValue([comment("guide please")]);
      await reconcileComments();
      expect(getRecentMediaComments).toHaveBeenCalledWith("token", "post_1", Date.parse("2026-12-03T12:00:00Z"));
      expect(queueAdd).toHaveBeenCalledTimes(1);
      expect(db.automation.update).toHaveBeenCalledWith({ where: { id: "auto_1" }, data: { rewindPending: false } });
    } finally {
      vi.useRealTimers();
    }
  });

  it("keeps a rewind pending after a sweep with errors, and never touches a campaign without one", async () => {
    db.automation.findMany.mockResolvedValue([campaign({ rewindPending: true }), campaign({ id: "auto_2" })]);
    getRecentMediaComments.mockRejectedValue(new Error("rate limited"));
    await reconcileComments();
    expect(db.automation.update).not.toHaveBeenCalled();
  });

  it("enqueues a matching comment with the full job payload, then records the sweep", async () => {
    db.automation.findMany.mockResolvedValue([campaign()]);
    const c = comment("send the guide please");
    getRecentMediaComments.mockResolvedValue([c, comment("nice reel")]);
    await reconcileComments();
    expect(queueAdd).toHaveBeenCalledTimes(1);
    expect(queueAdd).toHaveBeenCalledWith("process-comment", {
      instagramAccountId: ME,
      commentId: c.id,
      commentText: c.text,
      commenterId: c.from.id,
      commenterName: c.from.username,
      mediaId: "post_1",
      originalMediaId: undefined,
      source: "POLLING",
    });
    expect(queueAdd.mock.calls[0]).toHaveLength(2); // no job options: no jobId dedupe
    expect(events()).toEqual([
      {
        workspaceId: "ws_1",
        source: "SYSTEM",
        level: "INFO",
        message: 'Comment sweep "Guide" [guide]: 1 enqueued, 1 matched, 0 already replied',
        payload: { campaign: "Guide", keywords: "guide", matched: 1, alreadyReplied: 0, enqueued: 1, errors: [] },
      },
    ]);
  });

  it("skips the account's own comments, authorless ones and those the owner already answered", async () => {
    db.automation.findMany.mockResolvedValue([campaign()]);
    getRecentMediaComments.mockResolvedValue([
      comment("guide", { from: { id: ME } }),
      comment("guide", { from: undefined }),
      comment("guide", { replies: { data: [{ id: "r", from: { id: ME } }] } }),
      comment("guide", { replies: { data: [{ id: "r", from: { id: "someone" } }] } }),
    ]);
    await reconcileComments();
    expect(queueAdd.mock.calls.map((c) => c[1].commentId)).toEqual(["c4"]);
    expect(events()[0].payload).toMatchObject({ matched: 2, alreadyReplied: 1, enqueued: 1 });
  });

  it("matches any comment for an any-word campaign, and treats missing text as empty", async () => {
    db.automation.findMany.mockResolvedValue([campaign({ matchAnyWord: true })]);
    getRecentMediaComments.mockResolvedValue([comment("hello"), comment(undefined as unknown as string)]);
    await reconcileComments();
    expect(queueAdd.mock.calls.map((c) => c[1].commentText)).toEqual(["hello", ""]);
    expect(events()[0].message).toBe('Comment sweep "Guide" [(any word)]: 2 enqueued, 2 matched, 0 already replied');
  });

  it("honours whole-word matching", async () => {
    db.automation.findMany.mockResolvedValue([campaign({ wholeWordMatch: true })]);
    getRecentMediaComments.mockResolvedValue([comment("guidebook")]);
    await reconcileComments();
    expect(queueAdd).not.toHaveBeenCalled();
    db.automation.findMany.mockResolvedValue([campaign({ wholeWordMatch: false })]);
    await reconcileComments();
    expect(queueAdd).toHaveBeenCalledTimes(1);
  });

  it("skips comments already handled: a SENT DM, or a posted public reply when the campaign replies", async () => {
    db.automation.findMany.mockResolvedValue([campaign()]);
    getRecentMediaComments.mockResolvedValue([comment("guide"), comment("guide")]);
    db.dmLog.findMany.mockResolvedValue([{ commentId: "c1" }]);
    await reconcileComments();
    expect(db.dmLog.findMany).toHaveBeenCalledWith({
      where: { automationId: "auto_1", commentId: { in: ["c1", "c2"] }, status: "SENT" },
      select: { commentId: true },
    });
    expect(queueAdd.mock.calls.map((c) => c[1].commentId)).toEqual(["c2"]);

    seq = 0;
    db.dmLog.findMany.mockClear();
    db.automation.findMany.mockResolvedValue([campaign({ publicReplyEnabled: true })]);
    await reconcileComments();
    expect(db.dmLog.findMany).toHaveBeenCalledWith({
      where: { automationId: "auto_1", commentId: { in: ["c1", "c2"] }, publicReplySentAt: { not: null } },
      select: { commentId: true },
    });
  });

  it("does not query the DmLog when nothing needs action", async () => {
    db.automation.findMany.mockResolvedValue([campaign()]);
    getRecentMediaComments.mockResolvedValue([comment("nope")]);
    await reconcileComments();
    expect(db.dmLog.findMany).not.toHaveBeenCalled();
    expect(events()).toEqual([]); // nothing happened, nothing recorded
  });

  it("enqueues oldest first, at most 30 per media per sweep", async () => {
    db.automation.findMany.mockResolvedValue([campaign()]);
    const list = Array.from({ length: 35 }, () => comment("guide"));
    getRecentMediaComments.mockResolvedValue([...list].reverse());
    await reconcileComments();
    expect(queueAdd.mock.calls.map((c) => c[1].commentId)).toEqual(list.slice(0, 30).map((c) => c.id));
    expect(events()[0].payload).toMatchObject({ matched: 35, enqueued: 30 });
  });

  it("sweeps the post's ad copies too, pointing the worker back at the post", async () => {
    db.automation.findMany.mockResolvedValue([campaign()]);
    db.$queryRaw.mockResolvedValue([{ mediaId: "ad_1" }]);
    getRecentMediaComments.mockImplementation(async (_t: string, mediaId: string) =>
      mediaId === "ad_1" ? [comment("guide")] : [comment("guide")]
    );
    await reconcileComments();
    expect(getRecentMediaComments.mock.calls.map((c) => c[1])).toEqual(["post_1", "ad_1"]);
    expect(queueAdd.mock.calls.map((c) => [c[1].mediaId, c[1].originalMediaId])).toEqual([
      ["post_1", undefined],
      ["ad_1", "post_1"],
    ]);
  });

  it("sweeps the ten most recent posts for an any-post campaign", async () => {
    db.automation.findMany.mockResolvedValue([campaign({ postId: null, matchAnyPost: true })]);
    getUserMedia.mockResolvedValue([{ id: "m1" }, { id: "m2" }]);
    getRecentMediaComments.mockResolvedValue([comment("guide")]);
    await reconcileComments();
    expect(getUserMedia).toHaveBeenCalledWith("token", 10, ME);
    expect(db.$queryRaw).not.toHaveBeenCalled();
    expect(getRecentMediaComments.mock.calls.map((c) => c[1])).toEqual(["m1", "m2"]);
    expect(queueAdd.mock.calls.map((c) => c[1].originalMediaId)).toEqual([undefined, undefined]);
  });

  it("does nothing for a campaign with no post that is not any-post", async () => {
    db.automation.findMany.mockResolvedValue([campaign({ postId: null })]);
    await reconcileComments();
    expect(getUserMedia).not.toHaveBeenCalled();
    expect(getRecentMediaComments).not.toHaveBeenCalled();
    expect(events()).toEqual([]);
  });

  it("records a media-list failure as a warning", async () => {
    db.automation.findMany.mockResolvedValue([campaign({ postId: null, matchAnyPost: true })]);
    getUserMedia.mockRejectedValue(new MetaApiError(368, "Blocked"));
    await reconcileComments();
    expect(events()).toEqual([
      expect.objectContaining({
        level: "WARNING",
        message: 'Comment sweep "Guide" [guide]: 0 enqueued, 0 matched, 0 already replied',
        payload: expect.objectContaining({ errors: ["Media list: Meta 368: Blocked"] }),
      }),
    ]);
  });

  it("carries on with the next media when one comment fetch fails", async () => {
    db.automation.findMany.mockResolvedValue([campaign()]);
    db.$queryRaw.mockResolvedValue([{ mediaId: "ad_1" }]);
    getRecentMediaComments.mockImplementation(async (_t: string, mediaId: string) => {
      if (mediaId === "post_1") throw new Error("timeout");
      return [comment("guide")];
    });
    await reconcileComments();
    expect(queueAdd).toHaveBeenCalledTimes(1);
    expect(events()[0]).toMatchObject({ level: "WARNING", payload: { enqueued: 1, errors: ["Comments post_1: timeout"] } });
  });

  it("decrypts each account's token once, and reports a token it cannot decrypt", async () => {
    db.automation.findMany.mockResolvedValue([campaign({ name: "A" }), campaign({ name: "B" })]);
    decryptToken.mockImplementation(() => {
      throw new Error("bad key");
    });
    await reconcileComments();
    expect(decryptToken).toHaveBeenCalledTimes(1);
    expect(events().map((e) => [e.payload.campaign, e.payload.errors])).toEqual([
      ["A", ["Failed to decrypt access token"]],
      ["B", ["Failed to decrypt access token"]],
    ]);
    expect(getRecentMediaComments).not.toHaveBeenCalled();
  });

  it("an unexpected failure in one campaign is recorded and the next still runs", async () => {
    db.automation.findMany.mockResolvedValue([campaign({ name: "A" }), campaign({ name: "B", workspaceId: "ws_2" })]);
    getRecentMediaComments.mockResolvedValue([comment("guide")]);
    db.dmLog.findMany.mockRejectedValueOnce("db down").mockResolvedValue([]);
    await reconcileComments();
    expect(events()).toEqual([
      {
        workspaceId: "ws_1",
        source: "SYSTEM",
        level: "WARNING",
        message: 'Comment sweep "A" [guide]: 0 enqueued, 0 matched, 0 already replied',
        payload: { campaign: "A", keywords: "guide", matched: 0, alreadyReplied: 0, enqueued: 0, errors: ["Unknown error"] },
      },
      expect.objectContaining({ workspaceId: "ws_2", level: "INFO" }),
    ]);
  });

  it("an any-word campaign that fails outright reports its raw keyword list", async () => {
    db.automation.findMany.mockResolvedValue([campaign({ matchAnyWord: true, keywords: ["x", "y"] })]);
    getRecentMediaComments.mockResolvedValue([comment("hi")]);
    db.dmLog.findMany.mockRejectedValue(new Error("db down"));
    await reconcileComments();
    expect(events()[0].payload).toEqual({ campaign: "Guide", keywords: "x,y", matched: 0, alreadyReplied: 0, enqueued: 0, errors: ["db down"] });
  });

  it("a failing event write never breaks the sweep", async () => {
    db.automation.findMany.mockResolvedValue([campaign({ name: "A" }), campaign({ name: "B" })]);
    getRecentMediaComments.mockResolvedValue([comment("guide")]);
    db.operationalEvent.create.mockRejectedValue(new Error("write failed"));
    await expect(reconcileComments()).resolves.toBeUndefined();
    expect(db.operationalEvent.create).toHaveBeenCalledTimes(2);
  });
});

/*
 * The "every comment" campaign has no keywords, so the sweep used to find
 * nothing for it: a comment whose webhook never came, or whose reading ended
 * in silence, was lost for good.
 */
describe("the every-comment campaign", () => {
  const NOW = Date.parse("2026-12-10T12:00:00Z");
  const engagement = (extra: object = {}) => campaign({ id: "engage", keywords: [], postId: null, matchAnyPost: true, smartRepliesEnabled: true, ...extra });
  const at = (minutesAgo: number) => new Date(NOW - minutesAgo * 60_000).toISOString();
  const queued = () => queueAdd.mock.calls.map((c) => c[1].commentId);
  const row = (commentId: string, extra: object = {}) => ({ commentId, automationId: "engage", status: "IGNORED", category: "chat", source: "model", note: null, updatedAt: new Date(NOW - 2 * 3600_000), ...extra });

  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
    getUserMedia.mockResolvedValue([{ id: "m1", permalink: "https://www.instagram.com/p/AAA/" }]);
    db.automation.findMany.mockResolvedValue([engagement()]);
    return () => vi.useRealTimers();
  });

  it("finds the comments nobody answered, oldest first, three per sweep at uneven gaps", async () => {
    getRecentMediaComments.mockResolvedValue([20, 30, 40, 50, 60].map((m) => comment(`c at ${m}`, { timestamp: at(m) })));
    await reconcileComments();
    expect(queued()).toEqual(["c5", "c4", "c3"]);
    const delays = queueAdd.mock.calls.map((c) => c[2].delay as number);
    expect(delays[0]).toBeGreaterThanOrEqual(20_000);
    expect(delays[1] - delays[0]).toBeGreaterThanOrEqual(20_000);
    expect(delays[2]).toBeLessThanOrEqual(5 * 60_000);
  });

  it("leaves alone our own comments, ones we answered by hand, fresh ones, and people the owner talks to", async () => {
    getRecentMediaComments.mockResolvedValue([
      comment("ours", { from: { id: ME, username: "me" }, timestamp: at(60) }),
      comment("answered", { timestamp: at(60), replies: { data: [{ id: "r1", from: { id: "other-id", username: "me" }, timestamp: at(50) }] } }),
      comment("just now", { timestamp: at(3) }),
      comment("by hand", { timestamp: at(60) }),
      comment("owed", { timestamp: at(60) }),
    ]);
    db.contact.findMany.mockResolvedValue([{ igsid: "user4" }]);
    await reconcileComments();
    expect(queued()).toEqual(["c5"]);
  });

  it("reads again what ended in silence, never spam, abuse, a rejected reply or one already out", async () => {
    getRecentMediaComments.mockResolvedValue(Array.from({ length: 9 }, () => comment("hello", { timestamp: at(120) })));
    db.smartReply.findMany.mockResolvedValue([
      row("c1", { category: "spam" }), row("c2", { category: "abusive" }), row("c3", { status: "REJECTED" }),
      row("c4", { note: "they are talking to someone else in the thread" }), row("c5", { status: "FAILED", updatedAt: new Date(NOW - 5 * 60_000) }),
      row("c6"), row("c7", { status: "FAILED" }), row("c8", { status: "PENDING_APPROVAL" }), row("c9", { status: "SENT" }),
    ]);
    db.dmLog.findMany.mockResolvedValue([{ commentId: "c9" }]);
    await reconcileComments();
    expect(queued()).toEqual(["c6", "c7", "c8"]);
  });

  it("a reply still waiting for a yes the campaign asks for is not touched", async () => {
    db.automation.findMany.mockResolvedValue([engagement({ smartApprovalFirstN: 10 })]);
    getRecentMediaComments.mockResolvedValue([comment("hello", { timestamp: at(120) })]);
    db.smartReply.findMany.mockResolvedValue([row("c1", { status: "PENDING_APPROVAL" })]);
    await reconcileComments();
    expect(queueAdd).not.toHaveBeenCalled();
  });

  it("answers someone who wrote back in our thread, and not two strangers talking", async () => {
    const us = { id: "u1", from: { id: ME, username: "me" }, text: "thanks", timestamp: at(100) };
    const back = { id: "b1", from: { id: "p1", username: "p1" }, text: "any time", timestamp: at(60) };
    getRecentMediaComments.mockResolvedValue([
      comment("love it", { timestamp: at(120), replies: { data: [us, back] } }),
      comment("hi", { timestamp: at(120), replies: { data: [{ ...us, id: "u2" }, { ...back, id: "b2" }, { ...us, id: "u3", timestamp: at(30) }] } }),
    ]);
    await reconcileComments();
    expect(queueAdd.mock.calls.map((c) => [c[1].commentId, c[1].parentId])).toEqual([["b1", "c1"]]);
  });

  it("the backlog waits for the catch-up switch; with it on, three days, until a sweep finds nothing", async () => {
    const from = new Date(NOW - 3600_000);
    db.automation.findMany.mockResolvedValue([engagement({ sweepFrom: from })]);
    await reconcileComments();
    expect(getRecentMediaComments).toHaveBeenLastCalledWith("token", "m1", from.getTime());
    expect(db.automation.update).not.toHaveBeenCalled();

    db.automation.findMany.mockResolvedValue([engagement({ sweepFrom: from, rewindPending: true })]);
    getRecentMediaComments.mockResolvedValue([comment("old", { timestamp: at(48 * 60) })]);
    await reconcileComments();
    expect(getRecentMediaComments).toHaveBeenLastCalledWith("token", "m1", NOW - 72 * 3600_000);
    expect(queueAdd).toHaveBeenCalledTimes(1);
    expect(db.automation.update).not.toHaveBeenCalled();

    getRecentMediaComments.mockResolvedValue([]);
    await reconcileComments();
    expect(db.automation.update).toHaveBeenCalledWith({ where: { id: "engage" }, data: { rewindPending: false } });
  });

  it("reads a post once per sweep for all campaigns on it, and never the ones the owner keeps", async () => {
    getUserMedia.mockResolvedValue([{ id: "m1", permalink: "https://www.instagram.com/p/AAA/" }, { id: "m2", permalink: "https://www.instagram.com/p/KEEP/" }]);
    const mine = { ...account, excludedPostCodes: ["KEEP"] };
    db.automation.findMany.mockResolvedValue([campaign({ id: "a", postId: null, matchAnyPost: true, instagramAccount: mine }), campaign({ id: "b", postId: null, matchAnyPost: true, instagramAccount: mine })]);
    await reconcileComments();
    expect(getRecentMediaComments.mock.calls.map((c) => c[1])).toEqual(["m1"]);
  });
});
