import { describe, expect, it } from "vitest";
import {
  calculateCtr,
  normalizeTopKeywords,
  summarizeDmStatuses,
} from "../lib/tracking/analytics";

describe("calculateCtr", () => {
  it("is 0 with nothing sent, rounds to one place, caps at 100", () => {
    expect(calculateCtr(5, 0)).toBe(0);
    expect(calculateCtr(5, -1)).toBe(0);
    expect(calculateCtr(1, 3)).toBe(33.3);
    expect(calculateCtr(2, 3)).toBe(66.7);
    expect(calculateCtr(9, 3)).toBe(100);
    expect(calculateCtr(0, 3)).toBe(0);
  });
});

describe("summarizeDmStatuses", () => {
  it("reads every count shape and buckets by status", () => {
    expect(
      summarizeDmStatuses([
        { status: "SENT", _count: 2 },
        { status: "SENT", _count: { status: 3 } },
        { status: "FAILED", _count: { _all: 4 } },
        { status: "SKIPPED_COOLDOWN", _count: { status: 1, _all: 9 } },
        { status: "SKIPPED_X", _count: {} },
        { status: "PENDING", _count: 7 },
      ])
    ).toEqual({ sent: 5, skipped: 1, failed: 4 });
  });

  it("falls through a non-number status count to _all", () => {
    expect(
      summarizeDmStatuses([
        { status: "SENT", _count: { status: undefined, _all: 6 } },
      ])
    ).toEqual({ sent: 6, skipped: 0, failed: 0 });
  });

  it("is all zero for no rows", () => {
    expect(summarizeDmStatuses([])).toEqual({ sent: 0, skipped: 0, failed: 0 });
  });
});

describe("normalizeTopKeywords", () => {
  it("drops empty keywords, sorts by count then keyword, keeps five", () => {
    const rows = [
      { matchedKeyword: null, _count: 99 },
      { matchedKeyword: "", _count: 98 },
      { matchedKeyword: "b", _count: 3 },
      { matchedKeyword: "a", _count: { matchedKeyword: 3 } },
      { matchedKeyword: "c", _count: { _all: 10 } },
      { matchedKeyword: "d", _count: 1 },
      { matchedKeyword: "e", _count: 2 },
      { matchedKeyword: "f", _count: 0 },
    ];
    expect(normalizeTopKeywords(rows)).toEqual([
      { keyword: "c", count: 10 },
      { keyword: "a", count: 3 },
      { keyword: "b", count: 3 },
      { keyword: "e", count: 2 },
      { keyword: "d", count: 1 },
    ]);
    expect(normalizeTopKeywords(rows, 2).map((r) => r.keyword)).toEqual(["c", "a"]);
  });
});
