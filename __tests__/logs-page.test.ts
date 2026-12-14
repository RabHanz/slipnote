import { beforeEach, describe, expect, it, vi } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

process.env.TZ = "UTC";

const { seeded, search } = vi.hoisted(() => ({ seeded: [] as unknown[], search: { status: null as string | null } }));
vi.mock("react", async (importOriginal) => {
  const actual = await importOriginal<typeof import("react")>();
  return {
    ...actual,
    useState: (initial: unknown) => (seeded.length ? [seeded.shift(), () => {}] : actual.useState(initial)),
  };
});
vi.mock("next/navigation", () => ({ useSearchParams: () => new URLSearchParams(search.status ? { status: search.status } : {}) }));
vi.mock("@/components/account-select", () => ({
  default: (props: { accounts: unknown; value: string }) =>
    createElement("account-select", { "data-accounts": JSON.stringify(props.accounts), "data-value": props.value }),
}));

import LogsPage from "../app/(dashboard)/logs/page";

const log = (n: number, patch: Record<string, unknown> = {}) => ({
  id: `l${n}`,
  commenterId: `1784000000${n}`,
  commenterName: `person${n}`,
  commentText: `send me the guide ${n}`,
  kind: "Comment",
  postPermalink: `https://www.instagram.com/p/CODE${n}/`,
  status: "SENT",
  errorMessage: null,
  createdAt: "2026-12-14T09:05:00Z",
  automation: { name: "Fridge sheet", keywords: ["fridge"] },
  instagramAccount: { username: "brand" },
  ...patch,
});

interface Seed {
  logs?: unknown[];
  pagination?: { page: number; limit: number; total: number; totalPages: number } | null;
  loading?: boolean;
  status?: string;
  accounts?: unknown[];
  account?: string;
  page?: number;
}

/** Seeds useLogs' state in declaration order (rows, loading, query, accounts) and renders it; class-list whitespace is ignored. */
function render(seed: Seed) {
  seeded.length = 0;
  seeded.push(
    { logs: seed.logs ?? [], pagination: seed.pagination ?? null },
    seed.loading ?? false,
    { status: seed.status ?? "ALL", accountId: seed.account ?? "all", page: seed.page ?? 1 },
    seed.accounts ?? []
  );
  const html = renderToStaticMarkup(createElement(LogsPage));
  return html.replace(/class="([^"]*)"/g, (_, list: string) => `class="${list.trim().split(/\s+/).join(" ")}"`);
}

/** The state before the status filter, so the filter itself starts from the link. */
const startSeed = () => [{ logs: [], pagination: null }, false];

beforeEach(() => {
  seeded.length = 0;
  search.status = null;
});

describe("logs page", () => {
  it("shows five placeholder rows while loading", () => {
    expect(render({ loading: true })).toMatchSnapshot();
  });

  it("says when there are no logs", () => {
    const html = render({});
    expect(html).toContain("No logs found");
    expect(html).not.toContain("Previous");
  });

  it("renders rows, the picked filter, the account picker and the pager exactly as before", () => {
    const html = render({
      logs: [
        log(1),
        log(2, { commenterName: null, kind: "Message", postPermalink: null, status: "FAILED" }),
        log(3, { kind: "Button tap", status: "SKIPPED_DEDUP", postPermalink: "https://instagram.com/reel/XYZ" }),
        log(4, { status: "WEIRD" }),
      ],
      pagination: { page: 2, limit: 20, total: 45, totalPages: 3 },
      status: "SKIPPED_RATE_LIMIT",
      accounts: [
        { id: "a1", username: "brand", instagramId: "ig1" },
        { id: "a2", username: "other", instagramId: "ig2" },
      ],
      account: "a2",
      page: 2,
    });
    expect(html).toMatchSnapshot();
    expect(html).toContain("Showing 21–40 of 45");
    expect(html).toContain("@17840000");
    expect(html).toContain(">/p/CODE1<");
    expect(html).toContain(">/reel/XYZ<");
    expect(html).toContain("Dec 14, 09:05 AM");
  });

  it("disables Previous on the first page and Next on the last, and caps the range at the total", () => {
    const first = render({ logs: [log(1)], pagination: { page: 1, limit: 20, total: 45, totalPages: 3 }, page: 1 });
    expect(first).toMatch(/<button disabled=""[^>]*>Previous/);
    expect(first).not.toMatch(/<button disabled=""[^>]*>Next/);
    const last = render({ logs: [log(1)], pagination: { page: 3, limit: 20, total: 45, totalPages: 3 }, page: 3 });
    expect(last).toContain("Showing 41–45 of 45");
    expect(last).toMatch(/<button disabled=""[^>]*>Next/);
    expect(render({ logs: [log(1)], pagination: { page: 1, limit: 20, total: 5, totalPages: 1 } })).not.toContain("Showing");
  });

  it("starts on the status a link asks for, when it is one of the filters", () => {
    const picked = (html: string) => html.match(/<button class="[^"]*bg-accent\/15[^"]*">([^<]+)</)?.[1];
    const renderFromLink = (status: string | null) => {
      search.status = status;
      seeded.length = 0;
      seeded.push(...startSeed());
      return renderToStaticMarkup(createElement(LogsPage));
    };
    expect(picked(renderFromLink("FAILED"))).toBe("FAILED");
    expect(picked(renderFromLink("SKIPPED_DEDUP"))).toBe("DEDUP");
    expect(picked(renderFromLink("BOGUS"))).toBe("All");
    expect(picked(renderFromLink(null))).toBe("All");
  });

  it("names the filters", () => {
    const labels = [...render({}).matchAll(/<button[^>]*>([^<]+)<\/button>/g)].map((m) => m[1]);
    expect(labels).toEqual(["All", "SENT", "FAILED", "PENDING", "RATE LIMIT", "PLAN LIMIT", "DEDUP"]);
  });
});
