import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { recordEvent } = vi.hoisted(() => ({ recordEvent: vi.fn() }));
vi.mock("@/lib/spine/record", () => ({ recordEvent }));

import { slipRef } from "@/lib/spine/links";
import { issueSlip } from "@/lib/spine/slip";

const campaign = {
  id: "pb_1",
  workspaceId: "ws_1",
  instagramAccountId: "acct_1",
  name: "Start",
  trackedLinks: [{ slug: "abc", destinationUrl: "https://x.test" }, { slug: "def?s=old" }],
};

beforeEach(() => {
  recordEvent.mockReset().mockResolvedValue(undefined);
  vi.stubEnv("ENCRYPTION_KEY", "enc");
  vi.stubEnv("NEXTAUTH_SECRET", "auth");
  vi.useFakeTimers({ now: new Date("2026-12-14T10:00:00Z") });
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.useRealTimers();
});

describe("issueSlip", () => {
  it("leaves a campaign with no links alone and records nothing", async () => {
    for (const trackedLinks of [undefined, null, []]) {
      const plain = { ...campaign, trackedLinks };
      expect(await issueSlip(plain, "ig_9")).toBe(plain);
    }
    expect(recordEvent).not.toHaveBeenCalled();
  });

  it("records the slip once and puts it on every link, without touching the original", async () => {
    const slip = slipRef("enc", "pb_1", "ig_9");
    const out = await issueSlip(campaign, "ig_9");
    expect(recordEvent).toHaveBeenCalledTimes(1);
    expect(recordEvent).toHaveBeenCalledWith({
      workspaceId: "ws_1",
      type: "slip.issued",
      key: "slip:pb_1:ig_9",
      occurredAt: new Date("2026-12-14T10:00:00Z"),
      actor: "system",
      origin: "worker",
      instagramAccountId: "acct_1",
      automationId: "pb_1",
      igsid: "ig_9",
      slip,
      standalone: true,
    });
    expect(out).toEqual({
      ...campaign,
      trackedLinks: [
        { slug: `abc?s=${slip}`, destinationUrl: "https://x.test" },
        { slug: `def?s=${slip}` },
      ],
    });
    expect(campaign.trackedLinks[0].slug).toBe("abc");
  });

  it("derives the slip from ENCRYPTION_KEY, then NEXTAUTH_SECRET, then a fixed fallback", async () => {
    const slipOf = async () => (await issueSlip(campaign, "ig_9")).trackedLinks[0].slug.split("=")[1];
    expect(await slipOf()).toBe(slipRef("enc", "pb_1", "ig_9"));
    vi.stubEnv("ENCRYPTION_KEY", undefined);
    expect(await slipOf()).toBe(slipRef("auth", "pb_1", "ig_9"));
    vi.stubEnv("NEXTAUTH_SECRET", undefined);
    expect(await slipOf()).toBe(slipRef("slipnote", "pb_1", "ig_9"));
  });

  it("fails the send when the slip can't be recorded", async () => {
    recordEvent.mockRejectedValue(new Error("db down"));
    await expect(issueSlip(campaign, "ig_9")).rejects.toThrow("db down");
  });
});
