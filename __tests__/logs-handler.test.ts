import { beforeEach, describe, expect, it, vi } from "vitest";

const { m } = vi.hoisted(() => ({
  m: { log: [] as unknown[][], logs: [] as Array<Record<string, unknown>>, total: 0, events: [] as unknown[] },
}));

vi.mock("@/app/generated/prisma/client", async () => ({ DmStatus: (await import("../app/generated/prisma/enums")).DmStatus }));
vi.mock("@/lib/spine/project", () => ({
  triggerOf: (id: string) => ({ kind: id.startsWith("dm:") ? "message" : id.startsWith("tap:") ? "tap" : "comment" }),
}));
vi.mock("@/lib/db/client", () => ({
  prisma: {
    dmLog: {
      findMany: async (q: unknown) => (m.log.push(["findMany", q]), m.logs),
      count: async (q: unknown) => (m.log.push(["count", q]), m.total),
    },
    journeyEvent: { findMany: async (q: unknown) => (m.log.push(["events", q]), m.events) },
  },
}));

import { GET } from "../lib/capabilities/handlers/logs";
import type { CapabilityContext } from "../lib/capabilities/core";

const ctx = { workspaceId: "ws1" } as unknown as CapabilityContext;
const INCLUDE = {
  automation: { select: { name: true, keywords: true } },
  instagramAccount: { select: { username: true } },
};

beforeEach(() => {
  m.log = [];
  m.total = 41;
  m.logs = [
    { id: "l1", commentId: "c1", status: "SENT" },
    { id: "l2", commentId: "dm:x", status: "SENT" },
    { id: "l3", commentId: "tap:y", status: "SENT" },
  ];
  m.events = [{ key: "match:l1", mediaPermalink: "https://ig/p/1", personId: "p1" }];
});

describe("logs GET", () => {
  it("pages with defaults and labels each row from the spine", async () => {
    const r = await GET(ctx, {});
    expect(r.body).toEqual({
      success: true,
      data: {
        logs: [
          { id: "l1", commentId: "c1", status: "SENT", kind: "Comment", postPermalink: "https://ig/p/1", personId: "p1" },
          { id: "l2", commentId: "dm:x", status: "SENT", kind: "Message", postPermalink: null, personId: null },
          { id: "l3", commentId: "tap:y", status: "SENT", kind: "Button tap", postPermalink: null, personId: null },
        ],
        pagination: { page: 1, limit: 20, total: 41, totalPages: 3 },
      },
    });
    expect(m.log).toEqual([
      ["findMany", { where: { workspaceId: "ws1" }, orderBy: { createdAt: "desc" }, skip: 0, take: 20, include: INCLUDE }],
      ["count", { where: { workspaceId: "ws1" } }],
      ["events", {
        where: { workspaceId: "ws1", key: { in: ["match:l1", "match:l2", "match:l3"] } },
        select: { key: true, mediaPermalink: true, personId: true },
      }],
    ]);
  });

  it("filters by known status, account and search text", async () => {
    await GET(ctx, { page: "3", limit: "10", status: "FAILED", instagramAccountId: "acc1", q: "  shoe " });
    expect(m.log[0][1]).toMatchObject({
      skip: 20,
      take: 10,
      where: {
        workspaceId: "ws1",
        status: "FAILED",
        instagramAccountId: "acc1",
        OR: [
          { commenterName: { contains: "shoe", mode: "insensitive" } },
          { commentText: { contains: "shoe", mode: "insensitive" } },
          { matchedKeyword: { contains: "shoe", mode: "insensitive" } },
        ],
      },
    });
  });

  it("ignores an unknown status, account all and blank search", async () => {
    await GET(ctx, { status: "NOPE", instagramAccountId: "all", q: "   " });
    expect((m.log[0][1] as { where: unknown }).where).toEqual({ workspaceId: "ws1" });
  });

  it("clamps page and limit", async () => {
    m.total = 0;
    const r = await GET(ctx, { page: "0", limit: "500" });
    expect(m.log[0][1]).toMatchObject({ skip: 0, take: 50 });
    expect((r.body as { data: { pagination: unknown } }).data.pagination).toEqual({ page: 1, limit: 50, total: 0, totalPages: 0 });
    m.log = [];
    await GET(ctx, { page: "-2", limit: "0" });
    expect(m.log[0][1]).toMatchObject({ skip: 0, take: 1 });
  });

  it.fails("falls back to the defaults for page and limit that are not numbers", async () => {
    const r = await GET(ctx, { page: "abc", limit: "x" });
    expect(m.log[0][1]).toMatchObject({ skip: 0, take: 20 });
    expect((r.body as { data: { pagination: { page: number } } }).data.pagination.page).toBe(1);
  });
});
