/**
 * Follow to DM: the official "thanks for following" sweep and the unofficial
 * new-follower feed, which stays shut unless the owner opens it.
 */

import { beforeEach, describe, expect, it, vi } from "vitest";

const { mockPrisma, meta, spine } = vi.hoisted(() => ({
  mockPrisma: {
    instagramAccount: { findMany: vi.fn(), findUnique: vi.fn() },
    contact: { findMany: vi.fn(), update: vi.fn() },
    newFollower: { createMany: vi.fn(), findMany: vi.fn(), updateMany: vi.fn() },
  },
  meta: { getUserFollowStatus: vi.fn(), sendDirectMessage: vi.fn() },
  spine: { recordEvent: vi.fn() },
}));

vi.mock("@/lib/db/client", () => ({ prisma: mockPrisma }));
vi.mock("@/lib/meta/client", () => meta);
vi.mock("@/lib/meta/oauth", () => ({ decryptToken: (t: string) => `plain:${t}` }));
vi.mock("@/lib/spine/record", () => spine);
vi.mock("@/lib/instagram-accounts", () => ({
  getWorkspaceInstagramAccount: async (_ws: string, id: string) => ({ id }),
}));

import { isNewFollow, sweepFollowThanks, WINDOW_MS } from "../lib/follow/thanks";
import * as feed from "../lib/capabilities/handlers/new-followers";
import { PATCH as patchAccount } from "../lib/capabilities/handlers/account";

const ACCOUNT = {
  id: "acc1",
  workspaceId: "ws1",
  instagramId: "1784",
  accessToken: "enc",
  followThanksMessage: "Thanks for the follow!",
};

describe("isNewFollow", () => {
  it("is a new follow only when a seen no turns into a yes", () => {
    expect(isNewFollow(false, true)).toBe(true);
    expect(isNewFollow(null, true)).toBe(false); // followed before we ever asked
    expect(isNewFollow(true, true)).toBe(false);
    expect(isNewFollow(false, false)).toBe(false);
    expect(isNewFollow(false, null)).toBe(false); // Instagram did not say
  });
});

describe("sweepFollowThanks", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockPrisma.instagramAccount.findMany.mockResolvedValue([ACCOUNT]);
    meta.sendDirectMessage.mockResolvedValue({ recipient_id: "u", message_id: "m" });
  });

  it("asks only about people whose window is open, not paused, not thanked, not known followers", async () => {
    mockPrisma.contact.findMany.mockResolvedValue([]);
    const now = Date.UTC(2026, 11, 9, 4, 0, 0);
    await sweepFollowThanks(now);
    const where = mockPrisma.contact.findMany.mock.calls[0][0].where;
    expect(where.automationPaused).toBe(false);
    expect(where.followThankedAt).toBeNull();
    expect(where.lastInboundAt.gte.getTime()).toBe(now - WINDOW_MS);
    expect(where.AND[0]).toEqual({ OR: [{ followsBusiness: null }, { followsBusiness: false }] });
  });

  it("thanks once when a no turns into a yes, and records it on the spine", async () => {
    mockPrisma.contact.findMany.mockResolvedValue([{ id: "c1", igsid: "u1", username: "ana", followsBusiness: false }]);
    meta.getUserFollowStatus.mockResolvedValue(true);
    const result = await sweepFollowThanks();
    expect(meta.sendDirectMessage).toHaveBeenCalledWith("plain:enc", "1784", "u1", "Thanks for the follow!");
    expect(mockPrisma.contact.update).toHaveBeenCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ followThankedAt: expect.any(Date) }) })
    );
    expect(spine.recordEvent).toHaveBeenCalledWith(expect.objectContaining({ type: "follow.confirmed", igsid: "u1" }));
    expect(result).toEqual({ checked: 1, thanked: 1, errors: 0 });
  });

  it("sends nothing on a first answer: it only learns the baseline", async () => {
    mockPrisma.contact.findMany.mockResolvedValue([{ id: "c1", igsid: "u1", username: null, followsBusiness: null }]);
    meta.getUserFollowStatus.mockResolvedValue(false);
    const result = await sweepFollowThanks();
    expect(meta.sendDirectMessage).not.toHaveBeenCalled();
    expect(mockPrisma.contact.update).toHaveBeenCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ followsBusiness: false }) })
    );
    expect(result.thanked).toBe(0);
  });

  it("keeps the old answer when Instagram returns nothing", async () => {
    mockPrisma.contact.findMany.mockResolvedValue([{ id: "c1", igsid: "u1", username: null, followsBusiness: false }]);
    meta.getUserFollowStatus.mockResolvedValue(null);
    await sweepFollowThanks();
    const data = mockPrisma.contact.update.mock.calls[0][0].data;
    expect(data).not.toHaveProperty("followsBusiness");
    expect(meta.sendDirectMessage).not.toHaveBeenCalled();
  });

  it("does not mark someone thanked when the send fails", async () => {
    mockPrisma.contact.findMany.mockResolvedValue([{ id: "c1", igsid: "u1", username: null, followsBusiness: false }]);
    meta.getUserFollowStatus.mockResolvedValue(true);
    meta.sendDirectMessage.mockRejectedValue(new Error("window closed"));
    const result = await sweepFollowThanks();
    expect(result.errors).toBe(1);
    const thankedWrites = mockPrisma.contact.update.mock.calls.filter((c) => "followThankedAt" in c[0].data);
    expect(thankedWrites).toHaveLength(0);
  });
});

describe("unofficial new-follower feed", () => {
  const person = { workspaceId: "ws1", actor: { kind: "person" } } as never;
  const agent = {
    workspaceId: "ws1",
    actor: { kind: "agent", keyId: "k", agent: "a", client: "c", scopes: ["write"] },
  } as never;

  beforeEach(() => vi.clearAllMocks());

  it("refuses new usernames while the switch is off (the default)", async () => {
    mockPrisma.instagramAccount.findUnique.mockResolvedValue({ id: "acc1", unofficialFollowerFeedEnabled: false });
    const res = await feed.POST(person, { id: "acc1", usernames: ["ana"], source: "export" });
    expect(res.status).toBe(409);
    expect(mockPrisma.newFollower.createMany).not.toHaveBeenCalled();
  });

  it("queues cleaned, de-duplicated usernames when the owner has switched it on", async () => {
    mockPrisma.instagramAccount.findUnique.mockResolvedValue({ id: "acc1", unofficialFollowerFeedEnabled: true });
    mockPrisma.newFollower.createMany.mockResolvedValue({ count: 1 });
    const res = await feed.POST(person, { id: "acc1", usernames: ["@Ana", "ana", "bo.b"], source: "export" });
    expect(res.status).toBe(200);
    const rows = mockPrisma.newFollower.createMany.mock.calls[0][0].data.map((r: { username: string }) => r.username);
    expect(rows).toEqual(["ana", "bo.b"]);
    expect((res as { body: { data: { alreadyKnown: number } } }).body.data.alreadyKnown).toBe(1);
  });

  it("rejects something that is not a username", async () => {
    const res = await feed.POST(person, { id: "acc1", usernames: ["not a user!"], source: "export" });
    expect(res.status).toBe(400);
  });

  it("an agent key can never switch the feed on", async () => {
    mockPrisma.instagramAccount.findUnique.mockResolvedValue({ id: "acc1", accessToken: "enc", instagramId: "1784" });
    const res = await patchAccount(agent, { id: "acc1", unofficialFollowerFeedEnabled: true } as never);
    expect(res.status).toBe(403);
  });
});
