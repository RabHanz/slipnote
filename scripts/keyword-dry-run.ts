/**
 * Keyword dry-run: how the live matcher (exact, then Smart replies' typo match) treats the
 * comments people actually type for each keyword. No database, no Instagram call.
 *
 *   npx tsx scripts/keyword-dry-run.ts START REPLY STACK
 */
import { matchKeywords } from "@/lib/utils/keyword-matcher";
import { fuzzyKeywordMatch } from "@/lib/smart/fuzzy";

const keywords = process.argv.slice(2);
if (keywords.length === 0) {
  console.error("usage: keyword-dry-run.ts KEYWORD [KEYWORD...]");
  process.exit(2);
}

const variants = (k: string) => {
  const l = k.toLowerCase();
  const cap = l[0].toUpperCase() + l.slice(1);
  return [
    k, l, cap, `${k}!`, `${k} 🙏`, `🔥${l}🔥`, `${l} please`, `"${k}"`, `#${l}`, `${k}.`,
    `${l}${l.at(-1)}${l.at(-1)}`, // stretched: startttt
    l.slice(0, -1), // dropped last letter: star
    `${l.slice(0, 2)}${l[3] ?? ""}${l[2]}${l.slice(4)}`, // swapped letters
    `I want the ${l} one`,
    `${l}s`,
    "great post",
    "🔥🔥🔥",
  ];
};

let failures = 0;
for (const k of keywords) {
  console.log(`\n${k}`);
  for (const text of variants(k)) {
    const exact = matchKeywords(text, [k], true);
    const fuzzy = exact.matched ? null : fuzzyKeywordMatch(text, [k]);
    const how = exact.matched ? "exact" : fuzzy?.matched ? `typo (smart replies on)` : "no match";
    console.log(`  ${JSON.stringify(text).padEnd(28)} ${how}`);
    if (["great post", "🔥🔥🔥"].includes(text) && how !== "no match") failures++;
    if ([k, k.toLowerCase(), `${k}!`, `${k} 🙏`, `${k.toLowerCase()} please`].includes(text) && how !== "exact") failures++;
  }
}
console.log(failures === 0 ? "\nall expected outcomes held" : `\n${failures} unexpected outcomes`);
process.exit(failures === 0 ? 0 : 1);
