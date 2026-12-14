import { describe, expect, it } from "vitest";
import { foldDiacritics, matchKeywords, stripSpecialCharacters } from "../lib/utils/keyword-matcher";

// Every case below runs through all three exports; the snapshot is the pinned behaviour.
const TEXTS = [
  "LINK please",
  "link!!!",
  "🔥LINK🔥",
  "pls😍link",
  "L.I.N.K",
  "linking",
  "  spaced\t\nout  ",
  "PREÇO?",
  "PREÇO?",
  "cafés",
  "किताब चाहिए",
  "कि",
  "ガード",
  "Клод, привет",
  "1️⃣ guide",
  "❶LINK",
  "👨‍👩‍👧 family",
  "a+b (c) [d]",
  "x$y",
  "",
  "🙂",
  "ﬁle",
  "naïve café",
  "می‌خواهم",
];

const KEYWORDS = [["link"], ["preco"], ["café"], ["cafes"], ["किताब"], ["क"], ["клод"], ["guide"], ["a+b"], ["x$y"], ["file"], ["naive"], ["می‌خواهم"], ["🔥"], ["", "link"]];

describe("keyword matcher pins", () => {
  it("strips and folds each text the same way", () => {
    expect(TEXTS.map((t) => [t, stripSpecialCharacters(t), foldDiacritics(t)])).toMatchSnapshot();
  });

  it("matches each text against each keyword set, whole-word and partial", () => {
    const rows: string[] = [];
    for (const text of TEXTS) {
      for (const keywords of KEYWORDS) {
        const whole = matchKeywords(text, keywords);
        const partial = matchKeywords(text, keywords, false);
        if (whole.matched || partial.matched) {
          rows.push(`${JSON.stringify(text)} ~ ${JSON.stringify(keywords)}: whole=${whole.matchedKeyword ?? "-"} partial=${partial.matchedKeyword ?? "-"}`);
        }
      }
    }
    expect(rows).toMatchSnapshot();
  });

  it("returns the same empty result object shape", () => {
    expect(matchKeywords("", ["x"])).toEqual({ matched: false, matchedKeyword: null });
    expect(matchKeywords("x", [])).toEqual({ matched: false, matchedKeyword: null });
    expect(matchKeywords("!!!", ["x"])).toEqual({ matched: false, matchedKeyword: null });
    expect(matchKeywords("x", ["!!!"])).toEqual({ matched: false, matchedKeyword: null });
  });
});
