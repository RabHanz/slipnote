import { beforeEach, describe, expect, it, vi } from "vitest";

const { mockPrisma } = vi.hoisted(() => ({
  mockPrisma: {
    automation: {
      findFirst: vi.fn(),
    },
    dmLog: {
      groupBy: vi.fn(),
      findFirst: vi.fn(),
      count: vi.fn(),
    },
    linkClick: {
      count: vi.fn(),
    },
  },
}));

vi.mock("@/lib/db/client", () => ({
  prisma: mockPrisma,
}));

import { getCampaignReportBySlug } from "../lib/reports/data";
import { buildReportUrl, isReportBranded } from "../lib/reports/share";

const baseAutomation = {
  id: "automation_123",
  workspaceId: "workspace_123",
  name: "Product Link Drop",
  goal: "Product link request",
  postUrl: "https://instagram.com/p/example",
  keywords: ["LINK", "SHOP"],
  isActive: true,
  createdAt: new Date("2026-05-01T00:00:00.000Z"),
  updatedAt: new Date("2026-05-20T00:00:00.000Z"),
  reportShareSlug: "report_123",
  workspace: {
    name: "Acme Studio",
  },
  instagramAccount: {
    username: "acme",
  },
  trackedLinks: [
    {
      id: "link_123",
      slug: "tracked_123",
      destinationUrl: "https://www.example.com/product",
      _count: { clicks: 12 },
    },
  ],
};

beforeEach(() => {
  vi.clearAllMocks();
  mockPrisma.automation.findFirst.mockResolvedValue(baseAutomation);
  mockPrisma.dmLog.groupBy
    .mockResolvedValueOnce([
      { status: "SENT", _count: { _all: 20 } },
      { status: "FAILED", _count: { _all: 1 } },
      { status: "SKIPPED_RATE_LIMIT", _count: { _all: 2 } },
    ])
    .mockResolvedValueOnce([
      { matchedKeyword: "LINK", _count: { _all: 14 } },
      { matchedKeyword: "SHOP", _count: { _all: 6 } },
    ]);
  mockPrisma.linkClick.count.mockResolvedValue(12);
  mockPrisma.dmLog.findFirst.mockResolvedValue({
    dmSentAt: new Date("2026-05-20T12:00:00.000Z"),
    createdAt: new Date("2026-05-20T12:00:00.000Z"),
  });
  mockPrisma.dmLog.count.mockResolvedValue(2);
});

describe("campaign reports", () => {
  it("builds an unbranded report without private log data", async () => {
    const report = await getCampaignReportBySlug("report_123");

    expect(report).toMatchObject({
      shareSlug: "report_123",
      branded: false,
      workspace: { name: "Acme Studio" },
      campaign: {
        name: "Product Link Drop",
        instagramUsername: "acme",
      },
      metrics: {
        sent: 20,
        skipped: 2,
        failed: 1,
        clicks: 12,
        ctr: 60,
      },
      topKeywords: [
        { keyword: "LINK", count: 14 },
        { keyword: "SHOP", count: 6 },
      ],
      trackedLinks: [
        {
          destinationHost: "example.com",
          clicks: 12,
        },
      ],
    });
    expect(report?.daily).toHaveLength(7);
    expect("dmMessage" in (report?.campaign ?? {})).toBe(false);
  });

  it("returns null when a report slug is missing or disabled", async () => {
    mockPrisma.automation.findFirst.mockResolvedValueOnce(null);

    await expect(getCampaignReportBySlug("missing")).resolves.toBeNull();
  });

  it("builds report URLs and branding flags", () => {
    expect(buildReportUrl("abc123", "https://manychat-alternative.com/")).toBe(
      "https://manychat-alternative.com/reports/abc123"
    );
    expect(isReportBranded()).toBe(false);
  });
});

describe("campaign report, exactly", () => {
  const allCalls = () =>
    Object.entries(mockPrisma).flatMap(([model, methods]) =>
      Object.entries(methods).flatMap(([method, fn]) => fn.mock.calls.map((args: unknown[]) => [`${model}.${method}`, ...args]))
    );

  beforeEach(() => {
    process.env.TZ = "UTC";
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-12-14T15:30:00Z"));
    let n = 0;
    mockPrisma.dmLog.count.mockImplementation(async () => ++n);
    mockPrisma.linkClick.count.mockImplementation(async (args: { where: { createdAt?: unknown } }) => (args.where.createdAt ? 100 + ++n : 12));
  });

  it("returns the whole report, with a day for each of the last seven", async () => {
    const report = await getCampaignReportBySlug("report_123");
    expect(report).toMatchSnapshot();
    expect(report?.daily.map((d) => d.date)).toEqual(["Dec 8", "Dec 9", "Dec 10", "Dec 11", "Dec 12", "Dec 13", "Dec 14"]);
    vi.useRealTimers();
  });

  it("asks only for this campaign's own rows, and the share must be on and the campaign not deleted", async () => {
    await getCampaignReportBySlug("report_123");
    const calls = allCalls();
    expect(calls).toMatchSnapshot();
    expect(calls.filter(([c]) => c === "dmLog.count")).toHaveLength(7);
    expect(calls.filter(([c]) => c === "linkClick.count")).toHaveLength(8);
    vi.useRealTimers();
  });

  it("falls back to the log's creation time, then to null, for the last send", async () => {
    mockPrisma.dmLog.findFirst.mockResolvedValueOnce({ dmSentAt: null, createdAt: new Date("2026-12-01T00:00:00Z") });
    expect((await getCampaignReportBySlug("report_123"))?.metrics.latestSentAt).toEqual(new Date("2026-12-01T00:00:00Z"));
    mockPrisma.dmLog.groupBy.mockResolvedValueOnce([]).mockResolvedValueOnce([]);
    mockPrisma.dmLog.findFirst.mockResolvedValueOnce(null);
    expect((await getCampaignReportBySlug("report_123"))?.metrics.latestSentAt).toBeNull();
    vi.useRealTimers();
  });

  it("shows a link's raw destination when it isn't a valid URL, and drops www.", async () => {
    mockPrisma.automation.findFirst.mockResolvedValueOnce({
      ...baseAutomation,
      trackedLinks: [
        { id: "l1", slug: "a", destinationUrl: "not a url", _count: { clicks: 0 } },
        { id: "l2", slug: "b", destinationUrl: "https://shop.example.com/x?y=1", _count: { clicks: 3 } },
      ],
    });
    expect((await getCampaignReportBySlug("report_123"))?.trackedLinks).toEqual([
      { slug: "a", destinationHost: "not a url", clicks: 0 },
      { slug: "b", destinationHost: "shop.example.com", clicks: 3 },
    ]);
    vi.useRealTimers();
  });

  it("returns null for a campaign without a share slug", async () => {
    mockPrisma.automation.findFirst.mockResolvedValueOnce({ ...baseAutomation, reportShareSlug: null });
    expect(await getCampaignReportBySlug("report_123")).toBeNull();
    expect(mockPrisma.dmLog.groupBy).not.toHaveBeenCalled();
    vi.useRealTimers();
  });
});
