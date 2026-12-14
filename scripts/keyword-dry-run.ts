/**
 * Keyword dry-run: how the live matcher treats the comments people really type
 * for a keyword. It runs the exact match first and, when that misses, the typo
 * match Smart replies adds. No database and no Instagram call.
 *
 *   npx tsx scripts/keyword-dry-run.ts START REPLY STACK
 *
 * Exits 1 when a comment that must match exactly doesn't, or when unrelated
 * chatter matches at all; 2 when no keyword is given.
 */
import { fuzzyKeywordMatch } from "../lib/smart/fuzzy";
import { matchKeywords } from "../lib/utils/keyword-matcher";

type Outcome = "exact" | "typo (smart replies on)" | "no match";

/** Comments that have nothing to do with any keyword: these must never match. */
const CHATTER = ["great post", "🔥🔥🔥"];

/** The keyword as people type it, with punctuation, emoji, quotes, typos and filler. */
function commentsFor(keyword: string): string[] {
  const lower = keyword.toLowerCase();
  const last = lower.at(-1) ?? "";
  return [
    ...new Set([
      keyword,
      lower,
      lower.charAt(0).toUpperCase() + lower.slice(1),
      `${keyword}!`,
      `${keyword} 🙏`,
      `🔥${lower}🔥`,
      `${lower} please`,
      `"${keyword}"`,
      `#${lower}`,
      `${keyword}.`,
      lower + last + last, // stretched: starttt
      lower.slice(0, -1), // last letter dropped: star
      ...swappedLetters(lower), // two letters swapped: strat
      `I want the ${lower} one`,
      `${lower}s`,
      ...CHATTER,
    ]),
  ];
}

/** The keyword with two neighbouring letters swapped: the third and fourth, or the last two in a short word. */
function swappedLetters(word: string): string[] {
  const at = Math.min(2, word.length - 2);
  if (at < 0) return [];
  return [word.slice(0, at) + word[at + 1] + word[at] + word.slice(at + 2)];
}

/** Comments that must match exactly, typo matching or not. */
function mustMatchExactly(keyword: string): string[] {
  const lower = keyword.toLowerCase();
  return [keyword, lower, `${keyword}!`, `${keyword} 🙏`, `${lower} please`];
}

function outcomeOf(comment: string, keyword: string): Outcome {
  if (matchKeywords(comment, [keyword], true).matched) return "exact";
  return fuzzyKeywordMatch(comment, [keyword]).matched ? "typo (smart replies on)" : "no match";
}

const keywords = process.argv.slice(2);
if (keywords.length === 0) {
  console.error("usage: keyword-dry-run.ts KEYWORD [KEYWORD...]");
  process.exit(2);
}

let unexpected = 0;
for (const keyword of keywords) {
  console.log(`\n${keyword}`);
  const exactOnes = mustMatchExactly(keyword);
  for (const comment of commentsFor(keyword)) {
    const outcome = outcomeOf(comment, keyword);
    console.log(`  ${JSON.stringify(comment).padEnd(28)} ${outcome}`);
    if (CHATTER.includes(comment) && outcome !== "no match") unexpected++;
    if (exactOnes.includes(comment) && outcome !== "exact") unexpected++;
  }
}
console.log(unexpected === 0 ? "\nall expected outcomes held" : `\n${unexpected} unexpected outcomes`);
process.exit(unexpected === 0 ? 0 : 1);
