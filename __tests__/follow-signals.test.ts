/**
 * The two signals follow-to-dm reads: a follow answer stored on the contact
 * (a "no" that later turns "yes" is a new follow), and a warning the first
 * time Meta sends a change field nobody handles yet.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { updateMany, recordEvent, getUserFollowStatus } = vi.hoisted(() => ({
  updateMany: vi.fn(),
  recordEvent: vi.fn(),
  getUserFollowStatus: vi.fn(),
}));

vi.mock("@/lib/db/client", () => ({ prisma: { contact: { updateMany } } }));
vi.mock("@/lib/spine/record", () => ({ recordEvent }));
vi.mock("@/lib/meta/client", () => ({ getUserFollowStatus, MetaApiError: class extends Error {} }));

import { checkFollow } from "../lib/queue/dm-worker/follow-gate";
import { parseCommentEvents } from "../lib/meta/webhook";

const campaign = { id: "auto_1", workspaceId: "ws_1", instagramAccountId: "acc_1" };

beforeEach(() => {
  for (const f of [updateMany, recordEvent, getUserFollowStatus]) f.mockReset().mockResolvedValue(undefined);
  vi.spyOn(console, "log").mockImplementation(() => {});
  vi.spyOn(console, "warn").mockImplementation(() => {});
});
afterEach(() => vi.restoreAllMocks());

describe("checkFollow stores the answer on the contact", () => {
  it.each([true, false])("stores %s with the time it was asked", async (follows) => {
    getUserFollowStatus.mockResolvedValue(follows);
    await expect(checkFollow(campaign, "token", "ig_9")).resolves.toBe(follows);
    expect(updateMany).toHaveBeenCalledWith({
      where: { instagramAccountId: "acc_1", igsid: "ig_9" },
      data: { followsBusiness: follows, followCheckedAt: expect.any(Date) },
    });
  });

  it("stores nothing when Instagram cannot say", async () => {
    getUserFollowStatus.mockResolvedValue(null);
    await expect(checkFollow(campaign, "token", "ig_9")).resolves.toBeNull();
    expect(updateMany).not.toHaveBeenCalled();
  });

  it("still answers when the store fails", async () => {
    getUserFollowStatus.mockResolvedValue(true);
    updateMany.mockRejectedValue(new Error("db down"));
    await expect(checkFollow(campaign, "token", "ig_9")).resolves.toBe(true);
    expect(console.log).toHaveBeenCalledWith("[DM Worker] Follow answer not stored:", "db down");
  });
});

describe("unknown webhook fields", () => {
  const payload = (...fields: string[]) => ({
    object: "instagram",
    entry: [{ id: "ig_me", time: 0, changes: fields.map((field) => ({ field, value: {} })) }],
  });

  it("warns once per unknown field and never for the public ones", () => {
    parseCommentEvents(payload("comments", "live_comments", "mentions", "story_insights") as never);
    expect(console.warn).not.toHaveBeenCalled();
    parseCommentEvents(payload("follows", "comments") as never);
    expect(console.warn).toHaveBeenCalledTimes(1);
    expect(console.warn).toHaveBeenCalledWith("[webhook] Instagram sent a field Slipnote does not handle yet: follows");
  });

  it("says nothing about other object types", () => {
    parseCommentEvents({ object: "page", entry: [{ id: "x", time: 0, changes: [{ field: "feed", value: {} }] }] } as never);
    expect(console.warn).not.toHaveBeenCalled();
  });
});
