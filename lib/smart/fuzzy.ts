import {
  foldDiacritics,
  stripSpecialCharacters,
} from "@/lib/utils/keyword-matcher";

/**
 * Forgiving keyword match for Smart replies: "linkk", "lnik", "LINK pls" and
 * "can i get the link?" all count as asking for LINK. Deterministic and free,
 * so it runs before any model call.
 */
export interface FuzzyMatch {
  matched: boolean;
  keyword: string | null;
  /** The comment is the keyword and nothing else (emoji and punctuation aside). */
  alone: boolean;
  /** The matched word was spelled exactly (after case and accent folding). */
  exact: boolean;
  /** Word position of the earliest keyword hit in the comment; -1 when none. */
  index: number;
}

function normalise(text: string): string {
  return foldDiacritics(stripSpecialCharacters(text)).toLowerCase();
}

// "linkkkk" -> "link": people stretch letters, and that is not a typo.
function squeezeRepeats(word: string): string {
  return word.replace(/(\p{L})\1{2,}/gu, "$1");
}

/** Optimal string alignment distance (Levenshtein plus adjacent swaps). */
export function editDistance(a: string, b: string): number {
  const m = a.length;
  const n = b.length;
  const d: number[][] = Array.from({ length: m + 1 }, (_, i) =>
    Array.from({ length: n + 1 }, (_, j) => (i === 0 ? j : j === 0 ? i : 0))
  );
  for (let i = 1; i <= m; i++) {
    for (let j = 1; j <= n; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + cost);
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) {
        d[i][j] = Math.min(d[i][j], d[i - 2][j - 2] + 1);
      }
    }
  }
  return d[m][n];
}

// Short words tolerate nothing: "app" vs "add" is a different word.
function allowedTypos(length: number): number {
  if (length <= 3) return 0;
  if (length <= 6) return 1;
  return 2;
}

export function fuzzyKeywordMatch(text: string, keywords: string[]): FuzzyMatch {
  const none: FuzzyMatch = { matched: false, keyword: null, alone: false, exact: false, index: -1 };
  const cleaned = normalise(text);
  if (!cleaned) return none;
  const words = cleaned.split(" ").map(squeezeRepeats);

  let best: (FuzzyMatch & { distance: number }) | null = null;
  let first = -1;
  for (const keyword of keywords) {
    const kw = normalise(keyword);
    if (!kw) continue;
    const kwWords = kw.split(" ").length;
    // Compare the keyword against every run of the same number of words, so a
    // two-word keyword ("free guide") still matches inside a sentence.
    for (let i = 0; i + kwWords <= words.length; i++) {
      const candidate = words.slice(i, i + kwWords).join(" ");
      const distance = editDistance(candidate, kw);
      if (distance > allowedTypos(kw.length)) continue;
      if (first === -1 || i < first) first = i;
      if (!best || distance < best.distance) {
        best = {
          matched: true,
          keyword,
          alone: words.length === kwWords,
          exact: distance === 0,
          index: -1,
          distance,
        };
      }
    }
  }
  if (!best) return none;
  const { distance: _distance, ...match } = best;
  void _distance;
  return { ...match, index: first };
}
