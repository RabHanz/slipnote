import { beforeEach, describe, expect, it, vi } from "vitest";
import { createElement, isValidElement, type ReactElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";

const { seeded, chartProps } = vi.hoisted(() => ({
  seeded: [] as unknown[],
  chartProps: {} as Record<string, Record<string, unknown>>,
}));

vi.mock("react", async (importOriginal) => {
  const actual = await importOriginal<typeof import("react")>();
  return {
    ...actual,
    useState: (initial: unknown) => (seeded.length ? [seeded.shift(), () => {}] : actual.useState(initial)),
  };
});

// Each recharts part renders as a tag carrying its plain props, and keeps all its props for the tests.
vi.mock("recharts", () => {
  const part = (name: string) => function RechartsPart(props: Record<string, unknown> & { children?: ReactNode }) {
    chartProps[name] = props;
    const plain = Object.fromEntries(
      Object.entries(props)
        .filter(([k, v]) => k !== "children" && typeof v !== "function" && !isValidElement(v))
        .sort(([a], [b]) => a.localeCompare(b))
    );
    return createElement(`rc-${name.toLowerCase()}`, { "data-props": JSON.stringify(plain) }, props.children);
  };
  return Object.fromEntries(
    ["CartesianGrid", "Line", "LineChart", "ResponsiveContainer", "Tooltip", "XAxis", "YAxis"].map((n) => [n, part(n)])
  );
});

import FollowerChart, { type FollowerChartPoint } from "../components/follower-chart";

const days: FollowerChartPoint[] = [
  { date: "2026-12-11", followers: 12000, delta: null },
  { date: "2026-12-12", followers: 11990, delta: -10 },
  { date: "2026-12-13", followers: 12345, delta: 355 },
];

const render = (data: FollowerChartPoint[], followers: number | null, showTable?: boolean) => {
  if (showTable !== undefined) seeded.push(showTable);
  return renderToStaticMarkup(createElement(FollowerChart, { data, followers }));
};

beforeEach(() => {
  seeded.length = 0;
  for (const k of Object.keys(chartProps)) delete chartProps[k];
});

describe("follower chart", () => {
  it("says history is still collecting with no points and no count", () => {
    expect(render([], null)).toMatchSnapshot();
  });

  it("says one day is recorded with a single point", () => {
    expect(render([days[2]], 12400)).toMatchSnapshot();
  });

  it("draws the chart, taking the count from the last point when none is given", () => {
    const html = render(days, null);
    expect(html).toContain("12,345 now");
    expect(html).toContain("+345");
    expect(html).toMatchSnapshot();
  });

  it("shows a falling net in the error colour", () => {
    const html = render([days[2], { date: "2026-12-14", followers: 12000, delta: -345 }], 11999);
    expect(html).toContain('<span class="text-error">-345</span> over 2 days');
    expect(html).toContain("11,999 now");
  });

  it("lists the days newest first in table view", () => {
    expect(render(days, 12345, true)).toMatchSnapshot();
  });

  it("formats the axes", () => {
    render(days, null);
    const x = chartProps.XAxis.tickFormatter as (v: string) => string;
    const y = chartProps.YAxis.tickFormatter as (v: number) => string;
    expect(x("2026-12-13")).toBe("Dec 13");
    expect(x("2027-01-01")).toBe("Jan 1");
    expect([999, 1000, 1500, -1500, 999_999, 1_000_000, 2_540_000].map(y)).toEqual([
      "999", "1.0K", "1.5K", "-1.5K", "1000.0K", "1.0M", "2.5M",
    ]);
  });

  it("shows the day, the count and a non-zero change in the tooltip", () => {
    render(days, null);
    const content = chartProps.Tooltip.content as ReactElement<Record<string, unknown>>;
    const tip = (props: object) => renderToStaticMarkup(createElement(content.type as never, props));
    const at = (p: FollowerChartPoint) => tip({ active: true, payload: [{ payload: p }] });
    expect(tip({ active: false, payload: [{ payload: days[1] }] })).toBe("");
    expect(tip({ active: true, payload: [] })).toBe("");
    expect(at(days[0])).toMatchSnapshot();
    expect(at(days[1])).toContain('<p class="text-error">-10 that day</p>');
    expect(at(days[2])).toContain('<p class="text-success">+355 that day</p>');
    expect(at({ date: "2026-12-14", followers: 1234567, delta: 0 })).not.toContain("that day");
  });
});
