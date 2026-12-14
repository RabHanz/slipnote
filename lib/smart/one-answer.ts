import type { SmartDecision } from "./decide";
import { fuzzyKeywordMatch } from "./fuzzy";
import { matchKeywords } from "../utils/keyword-matcher";

/**
 * One comment gets one answer, from one campaign (the Director, 12 Dec 2026).
 * Before, every campaign on the account answered on its own, so "START TOOLS
 * BUILD" drew three replies, and any comment containing "build" also drew
 * BUILD's DM. These rules pick the single campaign that answers.
 */

/** The keyword settings of a campaign that decide whether, and where, a comment hits it. */
type KeywordRules = { keywords: string[]; matchAnyWord: boolean; wholeWordMatch: boolean; smartRepliesEnabled: boolean };

/** "Any word" campaigns take every comment, so they rank behind every real keyword hit. */
const ANY_WORD = Number.MAX_SAFE_INTEGER;
/** A plain-match hit whose word position the typo matcher can't give: after placed hits, before "any word". */
const UNPLACED = ANY_WORD - 1;

/**
 * The word position where the campaign's keyword first appears in the comment,
 * or null when the campaign wouldn't act on it. Smart campaigns accept typos
 * (the fuzzy rule decides); plain ones accept exactly what matchKeywords does,
 * placed by the fuzzy matcher when it can.
 */
export function keywordHitAt(text: string, campaign: KeywordRules): number | null {
  if (campaign.matchAnyWord) return ANY_WORD;
  const typoTolerant = fuzzyKeywordMatch(text, campaign.keywords);
  if (campaign.smartRepliesEnabled) return typoTolerant.matched ? typoTolerant.index : null;
  if (!matchKeywords(text, campaign.keywords, campaign.wholeWordMatch).matched) return null;
  return typoTolerant.matched ? typoTolerant.index : UNPLACED;
}

/** Which campaign answers by keyword: the earliest hit in the comment, the first campaign on a tie; -1 when none hit. */
export function earliestHit(hits: (number | null)[]): number {
  return lowestScore(hits, (at) => at);
}

/** How strongly each reading of a comment calls for an answer: asking for the resource first, then a question, then chat. */
const URGENCY: Record<SmartDecision["category"], number> = {
  keyword_only: 0,
  keyword_in_sentence: 0,
  gaming: 0,
  question: 1,
  chat: 2,
  spam: 9,
  abusive: 9,
};

/**
 * Which campaign answers a comment with no keyword in it: the one whose reading
 * calls most for an answer, the first campaign on a tie. A reading the model
 * said to ignore, or no reading at all, never answers; -1 when none does.
 */
export function bestSmart(readings: (Pick<SmartDecision, "category" | "ignore"> | null)[]): number {
  return lowestScore(readings, (reading) => (reading && !reading.ignore ? URGENCY[reading.category] : null));
}

/** The index of the lowest score, the earlier one on a tie; -1 when every score is null. */
function lowestScore<T>(items: T[], score: (item: T) => number | null): number {
  let winner = -1;
  let best = Infinity;
  items.forEach((item, index) => {
    const value = score(item);
    if (value !== null && value < best) [winner, best] = [index, value];
  });
  return winner;
}
