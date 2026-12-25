import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as z from "zod";

const m = vi.hoisted(() => ({
  contacts: vi.fn(),
  broadcasts: vi.fn(),
  create: vi.fn(),
  account: vi.fn(),
  sendBroadcast: vi.fn(),
}));
vi.mock("@/lib/db/client", () => ({ prisma: { contact: { findMany: m.contacts }, broadcast: { findMany: m.broadcasts, create: m.create } } }));
vi.mock("@/lib/instagram-accounts", () => ({
  getWorkspaceInstagramAccount: m.account,
  accountToActAs: async (ws: string, id: string) => {
    const account = await m.account(ws, id);
    return account ? { account } : { account: null, error: "Instagram account not connected." };
  },
}));
vi.mock("@/lib/broadcast-send", () => ({ sendBroadcast: m.sendBroadcast }));
vi.mock("@/lib/broadcast", () => ({
  splitAudience: (contacts: Array<{ tags: string[]; automationPaused: boolean }>, tag: string | null) => ({
    send: contacts.filter((c) => !c.automationPaused && (!tag || c.tags.includes(tag))),
  }),
}));

import type { CapabilityContext } from "@/lib/capabilities/core";
import { GET, POST, bodySchema } from "@/lib/capabilities/handlers/broadcasts";

const ctx = { workspaceId: "w1" } as CapabilityContext;
const NOW = new Date("2026-12-14T08:00:00Z");
const contact = (tags: string[], automationPaused = false) => ({ igsid: "i", lastInboundAt: NOW, automationPaused, tags });

beforeEach(() => {
  for (const fn of Object.values(m)) fn.mockReset();
  m.account.mockResolvedValue({ id: "acct_1" });
  m.create.mockImplementation(async ({ data }) => ({ id: "b1", ...data }));
  m.sendBroadcast.mockResolvedValue({ sent: 3, failed: 1, skipped: 2 });
  vi.useFakeTimers({ now: NOW, toFake: ["Date"] });
});
afterEach(() => vi.useRealTimers());

describe("broadcasts GET", () => {
  it("is empty, without a total, when the account isn't the workspace's", async () => {
    m.account.mockResolvedValue(null);
    expect((await GET(ctx, {})).body).toEqual({ success: true, data: { broadcasts: [], tags: [], reachable: 0 } });
    expect(m.account).toHaveBeenCalledWith("w1", null);
    expect(m.contacts).not.toHaveBeenCalled();
  });

  it("lists recent broadcasts, each tag once in order with its reach, and the whole reach", async () => {
    m.contacts.mockResolvedValue([contact(["vip", "buyer"]), contact(["buyer"]), contact(["vip"], true), contact([])]);
    m.broadcasts.mockResolvedValue([{ id: "b0" }]);
    expect((await GET(ctx, { instagramAccountId: "acct_1" })).body).toEqual({
      success: true,
      data: {
        broadcasts: [{ id: "b0" }],
        tags: [
          { tag: "buyer", reachable: 2 },
          { tag: "vip", reachable: 1 },
        ],
        reachable: 3,
        total: 4,
      },
    });
    expect(m.account).toHaveBeenCalledWith("w1", "acct_1");
    expect(m.contacts).toHaveBeenCalledWith({ where: { instagramAccountId: "acct_1" }, select: { igsid: true, lastInboundAt: true, automationPaused: true, tags: true } });
    expect(m.broadcasts).toHaveBeenCalledWith({ where: { workspaceId: "w1", instagramAccountId: "acct_1" }, orderBy: { createdAt: "desc" }, take: 20 });
  });
});

describe("broadcasts POST", () => {
  const send = (over: Record<string, unknown> = {}) => POST(ctx, { instagramAccountId: "acct_1", message: "  Hello  ", ...over });

  it("refuses bad input with the first problem, and someone else's account", async () => {
    expect(await send({ message: "   " })).toMatchObject({ status: 400, body: { success: false } });
    expect(await send({ scheduledAt: "tomorrow" })).toMatchObject({ status: 400 });
    m.account.mockResolvedValue(null);
    expect(await send()).toMatchObject({ status: 400, body: { success: false, error: "Instagram account not connected." } });
    expect(m.create).not.toHaveBeenCalled();
  });

  it("refuses a time more than a minute past", async () => {
    expect(await send({ scheduledAt: "2026-12-14T07:58:59Z" })).toMatchObject({ status: 400, body: { success: false, error: "Pick a time in the future" } });
    expect(m.create).not.toHaveBeenCalled();
  });

  it("sends now: stores it, sends it and reports the counts", async () => {
    const res = await send({ tag: " VIP ", attachments: undefined });
    expect(m.create).toHaveBeenCalledWith({
      data: { workspaceId: "w1", instagramAccountId: "acct_1", message: "Hello", attachments: [], tag: "vip", scheduledAt: null, status: "scheduled" },
    });
    expect(m.sendBroadcast).toHaveBeenCalledWith("b1");
    expect(res).toMatchObject({ status: 201, body: { success: true, data: { id: "b1", status: "sent", sentCount: 3, failedCount: 1, skippedCount: 2 } } });
    m.sendBroadcast.mockResolvedValue(null);
    expect((await send({ tag: "" })).body).toMatchObject({ data: { tag: null, sentCount: 0, failedCount: 0, skippedCount: 0 } });
  });

  it("sends at once a time up to a minute past or right now", async () => {
    for (const at of ["2026-12-14T07:59:30Z", "2026-12-14T08:00:00Z"]) {
      await send({ scheduledAt: at });
      expect(m.create.mock.calls.at(-1)![0].data.scheduledAt).toEqual(new Date(at));
    }
    expect(m.sendBroadcast).toHaveBeenCalledTimes(2);
  });

  it("schedules a future time without sending", async () => {
    const res = await send({ scheduledAt: "2026-12-14T10:00:00+01:00", tag: null });
    expect(res).toMatchObject({ status: 201, body: { success: true, data: { id: "b1", status: "scheduled", scheduledAt: new Date("2026-12-14T09:00:00Z") } } });
    expect(m.sendBroadcast).not.toHaveBeenCalled();
    await send({ scheduledAt: "2026-12-14T08:00:01Z" });
    expect(m.sendBroadcast).not.toHaveBeenCalled();
  });

  it("publishes the same input schema", () => {
    expect(z.toJSONSchema(bodySchema, { io: "input", unrepresentable: "any" })).toMatchSnapshot();
  });
});
