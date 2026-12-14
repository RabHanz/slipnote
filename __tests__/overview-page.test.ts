import { beforeEach, describe, expect, it, vi } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { OverviewResponse } from "../lib/capabilities/handlers/overview";

// The children have their own tests or need a browser; stand-ins show what they are given.
vi.mock("@/components/follower-chart", () => ({
  default: (props: object) => createElement("follower-chart", { "data-props": JSON.stringify(props) }),
}));
vi.mock("@/components/pwa", () => ({ InstallCard: () => createElement("install-card") }));
vi.mock("@/components/account-select", () => ({
  default: (props: { accounts: unknown; value: string }) =>
    createElement("account-select", { "data-accounts": JSON.stringify(props.accounts), "data-value": props.value }),
}));

// The page's state, seeded in the order useOverview declares it: the load state, the account, the range.
const { seeded } = vi.hoisted(() => ({ seeded: [] as unknown[] }));
vi.mock("react", async (importOriginal) => {
  const actual = await importOriginal<typeof import("react")>();
  return {
    ...actual,
    useState: (initial: unknown) => (seeded.length ? [seeded.shift(), () => {}] : actual.useState(initial)),
  };
});

import OverviewPage from "../app/(dashboard)/overview/page";

const data = (patch: Partial<OverviewResponse> = {}): OverviewResponse => ({
  account: { id: "a1", username: "brand" },
  accounts: [
    { id: "a1", username: "brand" },
    { id: "a2", username: "other" },
  ],
  requestedCount: 50,
  truncated: false,
  insightsAvailable: true,
  followers: 12345,
  followerHistory: [{ date: "2026-12-13", followers: 12000, delta: 5 } as OverviewResponse["followerHistory"][number]],
  totals: { posts: 2, views: 1_250_000, reach: 45_600, likes: 999, comments: 1000, saved: 0, shares: 7, interactions: 1 },
  posts: [
    {
      id: "p1", caption: "Fridge sheet", mediaType: "REEL", permalink: "https://ig.test/p/1",
      views: 1_200_000, reach: 40_000, likes: 900, comments: 1000, saved: 0, shares: 7, timestamp: "2026-12-10T12:00:00Z",
    },
    {
      id: "p2", caption: "", mediaType: "IMAGE", permalink: null,
      views: null, reach: 5_600, likes: 99, comments: 0, saved: null, shares: null, timestamp: "2026-11-02T12:00:00Z",
    },
  ] as unknown as OverviewResponse["posts"],
  ...patch,
});

function render(state: { data?: OverviewResponse | null; loading?: boolean; error?: string | null; account?: string; count?: string }) {
  seeded.length = 0;
  const load = state.loading
    ? { status: "loading" }
    : state.error
      ? { status: "error", message: state.error }
      : { status: "ready", data: state.data };
  seeded.push(load, state.account ?? "all", state.count ?? "50");
  return renderToStaticMarkup(createElement(OverviewPage));
}

beforeEach(() => {
  seeded.length = 0;
});

describe("overview page", () => {
  it("shows six placeholder tiles while loading", () => {
    expect(render({ loading: true })).toMatchSnapshot();
  });

  it("shows the error, with a connect link only when the error is about connecting", () => {
    const plain = render({ error: "Failed to load overview" });
    expect(plain).toMatchSnapshot();
    expect(plain).not.toContain("Connect Instagram");
    const connect = render({ error: "Please connect an Instagram account" });
    expect(connect).toContain('href="/api/instagram/connect"');
    expect(connect).toContain("Connect Instagram");
  });

  it("renders the overview exactly as before", () => {
    const html = render({ data: data(), account: "a2", count: "100" });
    expect(html).toMatchSnapshot();
    expect(html).toContain("1.3M");
    expect(html).toContain("45.6K");
    expect(html).toContain("1.0K");
    expect(html).toContain(">999<");
    expect(html).toContain("12,345 followers");
    expect(html).toContain("IMAGE post");
    expect(html).toContain('data-value="a2"');
  });

  it("covers the all-time, capped, one-account, no-insights, no-followers, no-posts case", () => {
    const html = render({
      data: data({
        requestedCount: "all",
        truncated: true,
        insightsAvailable: false,
        followers: null,
        accounts: [{ id: "a1", username: "brand" }],
        totals: { posts: 1, views: 0, reach: 0, likes: 0, comments: 0, saved: 0, shares: 0, interactions: 0 },
        posts: [],
      }),
      count: "all",
    });
    expect(html).toMatchSnapshot();
    expect(html).toContain("All-time — 1 post from @brand (capped at 1)");
    expect(html).toContain("Grant the insights permission");
    expect(html).toContain("No posts found");
    expect(html).not.toContain("<account-select");
    expect(html).not.toContain("followers</p>");
  });
});
