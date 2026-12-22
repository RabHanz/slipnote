import { fuzzyKeywordMatch } from "./fuzzy";
import { matchKeywords } from "../utils/keyword-matcher";

/**
 * One comment gets one answer, from one campaign (the Director, 12 Dec 2026).
 * Before, every campaign on the account answered on its own, so "START TOOLS
 * BUILD" drew three replies, and any comment containing "build" also drew
 * BUILD's DM. These rules pick the single campaign that answers. A comment
 * with no keyword is read once, for every campaign at a time (decide.ts offers).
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
  let winner = -1;
  let best = Infinity;
  hits.forEach((at, index) => {
    if (at !== null && at < best) [winner, best] = [index, at];
  });
  return winner;
}
