import { describe, it, expect } from "vitest";
import { bestSmart, earliestHit, keywordHitAt } from "@/lib/smart/one-answer";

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

  it("with no keyword, the model's classification picks one; ties go to campaign order", () => {
    const q = { category: "question" as const, ignore: false };
    const ask = { category: "keyword_in_sentence" as const, ignore: false };
    expect(bestSmart([q, null, ask, ask])).toBe(2);
    expect(bestSmart([q, q])).toBe(0);
    expect(bestSmart([{ category: "spam", ignore: true }, null])).toBe(-1);
  });
});
