import { beforeEach, describe, expect, it, vi } from "vitest";

const { mockPrisma, recordEvent } = vi.hoisted(() => ({
  mockPrisma: {
    trackedLink: { findUnique: vi.fn() },
    linkClick: { create: vi.fn() },
    journeyEvent: { findFirst: vi.fn() },
  },
  recordEvent: vi.fn(),
}));

vi.mock("@/lib/db/client", () => ({ prisma: mockPrisma }));
vi.mock("@/lib/spine/record", () => ({ recordEvent }));

import { GET } from "../app/r/[slug]/route";

const link = {
  id: "link_123",
  workspaceId: "workspace_123",
  automationId: "automation_123",
  destinationUrl: "https://example.com/offer",
  automation: { instagramAccountId: "instagram_account_123", keywords: ["START"], name: "Start here" },
};
const PHONE = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Instagram 350.0";

function get(url: string, headers: Record<string, string>) {
  return GET(new Request(url, { headers }) as Parameters<typeof GET>[0], { params: Promise.resolve({ slug: "abc123" }) });
}

beforeEach(() => {
  vi.clearAllMocks();
  mockPrisma.trackedLink.findUnique.mockResolvedValue(link);
  mockPrisma.linkClick.create.mockResolvedValue({ id: "click_1" });
  mockPrisma.journeyEvent.findFirst.mockResolvedValue(null);
  recordEvent.mockResolvedValue({ id: "e1", created: true });
});

describe("tracked link redirect route", () => {
  it("logs a workspace-isolated click and sends the person on with every utm field filled", async () => {
    const response = await get("https://slipnote.test/r/abc123", {
      "user-agent": PHONE,
      referer: "https://instagram.com/",
      "x-forwarded-for": "203.0.113.10",
    });

    expect(response.status).toBe(302);
    const to = new URL(response.headers.get("location")!);
    expect(to.origin + to.pathname).toBe("https://example.com/offer");
    expect(Object.fromEntries(to.searchParams)).toEqual({
      utm_source: "instagram",
      utm_medium: "dm",
      utm_campaign: "start",
      utm_content: "automation_123",
      utm_term: "start",
    });
    expect(mockPrisma.linkClick.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        workspaceId: "workspace_123",
        automationId: "automation_123",
        instagramAccountId: "instagram_account_123",
        trackedLinkId: "link_123",
        referrer: "https://instagram.com/",
      }),
    });
    expect(recordEvent).toHaveBeenCalledWith(
      expect.objectContaining({ type: "link.clicked", key: "click:click_1", personId: null, utmContent: "automation_123" })
    );
  });

  it("uses the campaign's own utm_campaign and utm_content when it has them", async () => {
    mockPrisma.trackedLink.findUnique.mockResolvedValue({
      ...link,
      automation: { ...link.automation, utmCampaign: "start", utmContent: "reel-intro" },
    });
    const response = await get("https://slipnote.test/r/abc123", { "user-agent": PHONE });
    const to = new URL(response.headers.get("location")!);

    expect(to.searchParams.get("utm_campaign")).toBe("start");
    expect(to.searchParams.get("utm_content")).toBe("reel-intro");
    expect(to.searchParams.get("utm_source")).toBe("instagram");
    expect(recordEvent).toHaveBeenCalledWith(expect.objectContaining({ type: "link.clicked", utmContent: "reel-intro" }));
  });

  it("ties a click to the person behind the slip and passes the slip on as sn_ref", async () => {
    mockPrisma.journeyEvent.findFirst.mockResolvedValue({ key: "slip:automation_123:igsid_9", personId: "person_9" });
    const response = await get("https://slipnote.test/r/abc123?s=Ab12Cd34Ef56Gh", { "user-agent": PHONE });

    expect(new URL(response.headers.get("location")!).searchParams.get("sn_ref")).toBe("Ab12Cd34Ef56Gh");
    expect(recordEvent).toHaveBeenCalledWith(
      expect.objectContaining({ type: "link.clicked", parentKey: "slip:automation_123:igsid_9", personId: "person_9", slip: "Ab12Cd34Ef56Gh" })
    );
  });

  it("keeps the owner's own utm tags and never trusts a slip it did not issue", async () => {
    mockPrisma.trackedLink.findUnique.mockResolvedValue({
      ...link,
      destinationUrl: "https://example.com/offer?utm_source=instagram&utm_medium=dm&utm_campaign=start&utm_content=pb_start",
    });
    const response = await get("https://slipnote.test/r/abc123?s=NotIssuedHere1", { "user-agent": PHONE });
    const to = new URL(response.headers.get("location")!);

    expect(to.searchParams.get("utm_content")).toBe("pb_start");
    expect(to.searchParams.get("sn_ref")).toBeNull();
    expect(recordEvent).toHaveBeenCalledWith(expect.objectContaining({ type: "link.clicked", personId: null, slip: null }));
  });

  it("records Instagram's link preview as a preview, not a click", async () => {
    const response = await get("https://slipnote.test/r/abc123?s=Ab12Cd34Ef56Gh", {
      "user-agent": "facebookexternalhit/1.1 (+http://www.facebook.com/externalhit_uatext.php)",
    });

    expect(response.headers.get("location")).toBe("https://example.com/offer");
    expect(mockPrisma.linkClick.create).not.toHaveBeenCalled();
    expect(recordEvent).toHaveBeenCalledTimes(1);
    expect(recordEvent).toHaveBeenCalledWith(expect.objectContaining({ type: "link.previewed" }));
  });

  it("redirects unknown slugs to the homepage without logging a click", async () => {
    mockPrisma.trackedLink.findUnique.mockResolvedValue(null);
    const response = await get("https://slipnote.test/r/missing", { "user-agent": PHONE });

    expect(response.status).toBe(302);
    expect(response.headers.get("location")).toBe("https://slipnote.test/");
    expect(mockPrisma.linkClick.create).not.toHaveBeenCalled();
    expect(recordEvent).not.toHaveBeenCalled();
  });
});
