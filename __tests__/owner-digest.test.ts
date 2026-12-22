import { beforeEach, describe, expect, it, vi } from "vitest";

const m = vi.hoisted(() => ({
  db: {
    workspace: { findMany: vi.fn() },
    smartReply: { findMany: vi.fn() },
    dmLog: { findMany: vi.fn() },
    operationalEvent: { findMany: vi.fn(), findFirst: vi.fn(), create: vi.fn() },
  },
  redis: new Map<string, string>(),
  emailOwners: vi.fn(),
}));
vi.mock("@/lib/db/client", () => ({ prisma: m.db }));
vi.mock("@/lib/env", () => ({ getBaseUrl: () => "https://notes.test/" }));
vi.mock("@/lib/person/escalate", () => ({ emailOwners: m.emailOwners }));
vi.mock("@/lib/queue/client", () => ({
  getRedisConnection: () => ({ get: async (k: string) => m.redis.get(k) ?? null, set: async (k: string, v: string) => void m.redis.set(k, v) }),
}));

import { digestMail, sendOwnerDigests } from "@/lib/smart/owner-digest";

const held = { commentId: "c1", commenterName: "mia", commentText: "love this", publicReply: "Thank you!", note: null };
const failed = { commentId: "c2", commenterName: "leo", commentText: "nice one", publicReply: "Glad you like it.", note: "not posted: Meta API Error 368: blocked" };
const NOW = new Date("2026-12-23T09:00:00Z");

beforeEach(() => {
  m.redis.clear();
  m.emailOwners.mockReset().mockResolvedValue({ sent: 1 });
  m.db.workspace.findMany.mockResolvedValue([{ id: "ws_1" }]);
  m.db.smartReply.findMany.mockImplementation(async (a: { where: { status: string } }) => (a.where.status === "FAILED" ? [failed] : [held]));
  m.db.dmLog.findMany.mockResolvedValue([{ commentId: "c2", commenterName: "leo", commentText: "nice one", errorMessage: "x" }]);
  m.db.operationalEvent.findMany.mockResolvedValue([]);
});

describe("the owner's digest", () => {
  it("is one mail for everything held or refused, then nothing for four hours", async () => {
    await sendOwnerDigests(NOW);
    expect(m.emailOwners).toHaveBeenCalledTimes(1);
    const [workspaceId, mail] = m.emailOwners.mock.calls[0];
    expect(workspaceId).toBe("ws_1");
    expect(mail.subject).toBe("Replies: 1 waiting for your OK, 1 did not go out");
    expect(mail.text).toBe(
      [
        'Waiting for your OK (1)\n- @mia: "love this" | our reply: "Thank you!"',
        'Did not go out (1)\n- @leo: "nice one" | our reply: "Glad you like it." | not posted: Meta API Error 368: blocked',
        "See them all: https://notes.test/inbox?view=smart",
      ].join("\n\n")
    );
    await sendOwnerDigests(new Date(NOW.getTime() + 3 * 3600_000));
    expect(m.emailOwners).toHaveBeenCalledTimes(1);
    await sendOwnerDigests(new Date(NOW.getTime() + 4 * 3600_000));
    expect(m.emailOwners).toHaveBeenCalledTimes(2);
    // Only what is new since the last one.
    expect(m.db.smartReply.findMany.mock.calls.at(-1)![0].where).toMatchObject({ updatedAt: { gt: NOW } });
  });

  it("sends nothing when there is nothing to say, and looks again at the next sweep", async () => {
    m.db.smartReply.findMany.mockResolvedValue([]);
    m.db.dmLog.findMany.mockResolvedValue([]);
    await sendOwnerDigests(NOW);
    expect(m.emailOwners).not.toHaveBeenCalled();
    expect(m.redis.size).toBe(0);
  });

  it("shows ten and counts the rest, and escapes what people wrote", () => {
    const mail = digestMail({ held: Array.from({ length: 12 }, () => ({ who: null, comment: "<b>hi</b>", reply: null })), failed: [], other: [], url: "https://notes.test" });
    expect(mail?.text).toContain("and 2 more");
    expect(mail?.html).toContain("&lt;b&gt;hi&lt;/b&gt;");
  });
});
