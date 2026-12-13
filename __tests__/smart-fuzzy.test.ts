import { describe, it, expect } from "vitest";
import { editDistance, fuzzyKeywordMatch } from "@/lib/smart/fuzzy";

describe("fuzzy keyword match", () => {
  it("matches the keyword alone, any case, with emoji", () => {
    expect(fuzzyKeywordMatch("LINK 🔥", ["link"])).toMatchObject({
      matched: true,
      alone: true,
      exact: true,
    });
  });

  it("forgives typos, swaps and stretched letters", () => {
    for (const text of ["lnik", "linkk", "linkkkkk", "lunk", "Lіnk!!"]) {
      expect(fuzzyKeywordMatch(text, ["link"]).matched, text).toBe(true);
    }
    expect(fuzzyKeywordMatch("lnik", ["link"]).exact).toBe(false);
    expect(fuzzyKeywordMatch("templte", ["template"]).matched).toBe(true);
  });

  it("finds the keyword inside a sentence", () => {
    const m = fuzzyKeywordMatch("can you send me the guid please", ["guide"]);
    expect(m).toMatchObject({ matched: true, alone: false, keyword: "guide" });
    expect(fuzzyKeywordMatch("send the free guide", ["free guide"]).matched).toBe(true);
  });

  it("does not stretch short keywords or match unrelated words", () => {
    expect(fuzzyKeywordMatch("add", ["app"]).matched).toBe(false);
    expect(fuzzyKeywordMatch("great video thanks", ["link"]).matched).toBe(false);
    expect(fuzzyKeywordMatch("", ["link"]).matched).toBe(false);
  });

  it("computes edit distance with adjacent swaps as one edit", () => {
    expect(editDistance("lnik", "link")).toBe(1);
    expect(editDistance("kitten", "sitting")).toBe(3);
  });
});
