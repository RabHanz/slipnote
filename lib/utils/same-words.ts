/** The words that carry a line, in any script: three letters or more, once each. */
export const wordsOf = (s: string): Set<string> => new Set(s.toLowerCase().match(/[\p{L}\p{N}]{3,}/gu) ?? []);

/** Pure. How much two lines say the same thing, 0 to 1: the shared words over the longer line's words. */
export function sameWords(a: string, b: string): number {
  const x = wordsOf(a);
  const y = wordsOf(b);
  if (x.size === 0 || y.size === 0) return 0;
  return [...x].filter((w) => y.has(w)).length / Math.max(x.size, y.size);
}

const stems = (s: string) => new Set([...wordsOf(s)].filter((w) => w.length >= 6).map((w) => w.slice(0, 6)));

/**
 * Pure. The word we keep leaning on with one person: in this line, in two or more lines they already
 * got, and not in what they just wrote. That is a joke worn out ("your inner sceptic", a third time).
 */
export function wornWord(line: string, said: string[], theirs: string): string | null {
  const own = stems(theirs);
  const before = said.map(stems);
  return [...wordsOf(line)].find((w) => w.length >= 6 && !own.has(w.slice(0, 6)) && before.filter((b) => b.has(w.slice(0, 6))).length >= 2) ?? null;
}
