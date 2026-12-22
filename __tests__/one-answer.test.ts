import { describe, it, expect } from "vitest";
import { earliestHit, keywordHitAt } from "@/lib/smart/one-answer";

const campaign = (keyword: string, smart = true) => ({
  keywords: [keyword],
  matchAnyWord: false,
  wholeWordMatch: true,
  smartRepliesEnabled: smart,
});

describe("one campaign answers a comment", () => {
  it("a comment matching START, TOOLS and BUILD goes to the earliest keyword only", () => {
    const text = "tools please, or start, I want to build";
    const hits = [campaign("START"), campaign("TOOLS", false), campaign("BUILD")].map((c) => keywordHitAt(text, c));
    expect(hits).toEqual([3, 0, 7]);
    expect(earliestHit(hits)).toBe(1);
  });

  it("a typo within the edit-distance rule is still a keyword hit; no keyword is null", () => {
    expect(keywordHitAt("biuld", campaign("BUILD"))).toBe(0);
    expect(keywordHitAt("biuld", campaign("BUILD", false))).toBeNull();
    expect(keywordHitAt("the doll is so cute", campaign("BUILD"))).toBeNull();
    expect(earliestHit([null, null])).toBe(-1);
  });


  it("an any-word campaign matches last; a plain match the typo rule can't place comes just before it", () => {
    const anyWord = { ...campaign("START"), matchAnyWord: true };
    expect(keywordHitAt("nothing to do with it", anyWord)).toBe(Number.MAX_SAFE_INTEGER);
    const substring = { ...campaign("BUILD", false), wholeWordMatch: false };
    expect(keywordHitAt("rebuilding", substring)).toBe(Number.MAX_SAFE_INTEGER - 1);
    expect(earliestHit([Number.MAX_SAFE_INTEGER, Number.MAX_SAFE_INTEGER - 1, 4])).toBe(2);
    expect(earliestHit([Number.MAX_SAFE_INTEGER, Number.MAX_SAFE_INTEGER - 1])).toBe(1);
  });

  it("ties on position go to campaign order; position 0 is a real hit", () => {
    expect(earliestHit([null, 2, 2, 0, 0])).toBe(3);
    expect(earliestHit([0])).toBe(0);
  });

});
