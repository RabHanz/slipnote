import { beforeEach, describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";

const { getCampaignReportBySlug, notFound } = vi.hoisted(() => ({
  getCampaignReportBySlug: vi.fn(),
  notFound: vi.fn(() => {
    throw new Error("NOT_FOUND");
  }),
}));
vi.mock("@/lib/reports/data", () => ({ getCampaignReportBySlug }));
vi.mock("next/navigation", () => ({ notFound }));

import ReportPage, { generateMetadata } from "../app/reports/[shareSlug]/page";

type Report = NonNullable<Awaited<ReturnType<typeof import("../lib/reports/data").getCampaignReportBySlug>>>;

// Noon UTC so the en-US date reads the same in every server time zone.
const day = (iso: string) => new Date(`${iso}T12:00:00Z`);

const report = (patch: Partial<Report> = {}): Report => ({
  shareSlug: "abc",
  reportUrl: "https://sn.test/reports/abc",
  generatedAt: day("2026-12-14"),
  branded: true,
  workspace: { name: "Studio North" },
  campaign: {
    name: "Fridge sheet",
    goal: "Grow the list",
    postUrl: "https://ig.test/p/1",
    keywords: ["fridge", "sheet"],
    isActive: true,
    createdAt: day("2026-11-02"),
    updatedAt: day("2026-11-03"),
    instagramUsername: "brand",
  },
  metrics: { sent: 40, skipped: 3, failed: 1, clicks: 10, ctr: 25, latestSentAt: day("2026-12-13") },
  topKeywords: [
    { keyword: "fridge", count: 30 },
    { keyword: "sheet", count: 10 },
  ],
  daily: [
    { date: "Dec 8", sent: 0, clicks: 0 },
    { date: "Dec 9", sent: 20, clicks: 5 },
    { date: "Dec 10", sent: 10, clicks: 1 },
    { date: "Dec 11", sent: 5, clicks: 2 },
    { date: "Dec 12", sent: 3, clicks: 1 },
    { date: "Dec 13", sent: 2, clicks: 1 },
    { date: "Dec 14", sent: 0, clicks: 0 },
  ],
  trackedLinks: [{ slug: "s1", destinationHost: "shop.test", clicks: 10 }],
  ...patch,
} as Report);

const params = (shareSlug = "abc") => ({ params: Promise.resolve({ shareSlug }) });

async function render(r: Report | null) {
  getCampaignReportBySlug.mockResolvedValueOnce(r);
  return renderToStaticMarkup(await ReportPage(params()));
}

beforeEach(() => {
  getCampaignReportBySlug.mockReset();
  notFound.mockClear();
});

describe("shared campaign report page", () => {
  it("renders a full, branded report exactly as before", async () => {
    const html = await render(report());
    expect(getCampaignReportBySlug).toHaveBeenCalledWith("abc");
    expect(html).toMatchSnapshot();
  });

  it("renders an empty, unbranded, paused report exactly as before", async () => {
    const html = await render(
      report({
        branded: false,
        campaign: { ...report().campaign, goal: null, postUrl: null, isActive: false, keywords: [] },
        metrics: { sent: 0, skipped: 0, failed: 0, clicks: 0, ctr: 0, latestSentAt: null },
        topKeywords: [],
        trackedLinks: [],
        daily: report().daily.map((d) => ({ ...d, sent: 0, clicks: 0 })),
      })
    );
    expect(html).toMatchSnapshot();
    expect(html).toContain("No sends yet");
    expect(html).toContain("Paused campaign");
    expect(html).toContain("Not attached");
    expect(html).not.toContain("Slipnote");
  });

  it("scales the day bars to the busiest day, with a 4% floor", async () => {
    const html = await render(report());
    expect(html).toContain('style="height:100%" title="20 sent"');
    expect(html).toContain('style="height:25%" title="5 clicks"');
    expect(html).toContain('style="height:4%" title="0 sent"');
    expect(html).toContain('style="height:50%" title="10 sent"');
  });

  it("shows not found for an unknown or unshared slug", async () => {
    await expect(render(null)).rejects.toThrow("NOT_FOUND");
    expect(notFound).toHaveBeenCalled();
  });

  it("titles the page and keeps it out of search engines", async () => {
    getCampaignReportBySlug.mockResolvedValueOnce(report());
    expect(await generateMetadata(params())).toEqual({
      title: "Fridge sheet Campaign Report",
      description: "Read-only Instagram comment-to-DM campaign report for Fridge sheet.",
      robots: { index: false, follow: false },
    });
    getCampaignReportBySlug.mockResolvedValueOnce(null);
    expect(await generateMetadata(params("zzz"))).toEqual({
      title: "Report Not Found",
      robots: { index: false, follow: false },
    });
    expect(getCampaignReportBySlug).toHaveBeenLastCalledWith("zzz");
  });
});
