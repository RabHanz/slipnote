import { fuzzyKeywordMatch } from "./fuzzy";
import { matchKeywords } from "@/lib/utils/keyword-matcher";
import type { SmartDecision } from "./decide";

/**
 * One campaign answers a comment (the Director, 12 Dec 2026): every campaign on
 * an account used to answer the same comment, so "START TOOLS BUILD" got three
 * replies and any comment with "build" in it also got BUILD's DM.
 */

type Matchable = { keywords: string[]; matchAnyWord: boolean; wholeWordMatch: boolean; smartRepliesEnabled: boolean };

const LAST = Number.MAX_SAFE_INTEGER;

/**
 * Where the campaign's keyword first appears in the comment (word position), or
 * null when the comment carries no keyword the campaign would act on. Smart
 * campaigns count typos within the fuzzy rule; plain ones count what
 * matchKeywords accepts. "Any word" campaigns match last.
 */
export function keywordHitAt(text: string, c: Matchable): number | null {
  if (c.matchAnyWord) return LAST;
  const fuzzy = fuzzyKeywordMatch(text, c.keywords);
  if (c.smartRepliesEnabled) return fuzzy.matched ? fuzzy.index : null;
  if (!matchKeywords(text, c.keywords, c.wholeWordMatch).matched) return null;
  return fuzzy.matched ? fuzzy.index : LAST - 1;
}

/** The campaign whose keyword appears earliest; campaign order breaks ties. -1 when none hit. */
export function earliestHit(hits: (number | null)[]): number {
  let win = -1;
  hits.forEach((at, i) => {
    if (at !== null && (win === -1 || at < (hits[win] as number))) win = i;
  });
  return win;
}

// Asking for the resource beats a question, a question beats chat.
const RANK: Record<SmartDecision["category"], number> = {
  keyword_only: 0,
  keyword_in_sentence: 0,
  gaming: 0,
  question: 1,
  chat: 2,
  spam: 9,
  abusive: 9,
};

/** No keyword in the comment: the model's classification picks one campaign; campaign order breaks ties. -1 when none acts. */
export function bestSmart(decisions: (Pick<SmartDecision, "category" | "ignore"> | null)[]): number {
  let win = -1;
  decisions.forEach((d, i) => {
    if (!d || d.ignore) return;
    if (win === -1 || RANK[d.category] < RANK[decisions[win]!.category]) win = i;
  });
  return win;
}
