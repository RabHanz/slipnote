/**
 * Decides whether a comment asks for a campaign: does its text contain any of
 * the campaign's keywords?
 *
 * Both the comment and each keyword are normalised the same way first:
 * emoji and punctuation become spaces, case is ignored, and accents on Latin
 * letters are dropped ("PREÇO" matches "preco" both ways). Every script works:
 * letters are Unicode letters, not ASCII `\w`, so a Cyrillic, Devanagari or CJK
 * keyword matches like a Latin one.
 *
 * Two modes: whole word (the default; "link" doesn't fire on "linking") and
 * partial (any substring).
 */

export interface KeywordMatchResult {
  matched: boolean;
  /** The keyword as the campaign spelled it, so the log shows the owner's word. */
  matchedKeyword: string | null;
}

const NO_MATCH: Readonly<KeywordMatchResult> = { matched: false, matchedKeyword: null };

// Pictographs separate words like punctuation does.
const PICTOGRAPHS =
  /[\u{1F600}-\u{1F64F}\u{1F300}-\u{1F5FF}\u{1F680}-\u{1F6FF}\u{1F1E0}-\u{1F1FF}\u{2600}-\u{26FF}\u{2700}-\u{27BF}\u{1F900}-\u{1F9FF}\u{1FA00}-\u{1FA6F}\u{1FA70}-\u{1FAFF}]/gu;
// The invisible glue inside emoji sequences (variation selectors, the
// zero-width joiner, the keycap mark) goes without a trace: the ZWJ also sits
// inside words in Indic scripts and must not split them.
const EMOJI_GLUE = /[\u{FE00}-\u{FE0F}\u{200D}\u{20E3}]/gu;
// Letters keep their combining marks (\p{M}): a Devanagari vowel sign or a
// decomposed accent is part of its letter, not punctuation.
const NOT_WORD_CHAR = /[^\p{L}\p{M}\p{N}\s]/gu;
const WORD_CHAR = "[\\p{L}\\p{M}\\p{N}]";

/** Letters (any script, with their marks), numbers and single spaces; everything else gone. */
export function stripSpecialCharacters(text: string): string {
  return text
    .replace(EMOJI_GLUE, "")
    .replace(PICTOGRAPHS, " ")
    .replace(NOT_WORD_CHAR, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * Drops the accents of Latin letters and leaves every other script exactly as
 * it was.
 *
 * Why not the usual `normalize("NFD").replace(/\p{M}/gu, "")`: outside Latin a
 * combining mark carries meaning. It would turn Devanagari "किताब" into "कतब",
 * strip Thai and Arabic vowels, fold Cyrillic "й" into "и" and Ukrainian "ї"
 * into "і", and make Japanese "ガード" read "カート", another word.
 *
 * Text is decomposed first so precomposed (U+00E9) and decomposed
 * (U+0065 U+0301) input fold alike; Instagram sends both.
 */
export function foldDiacritics(text: string): string {
  let folded = "";
  let latinBase = false;
  for (const char of text.normalize("NFD")) {
    if (/\p{M}/u.test(char)) {
      // A mark belongs to the letter before it, so that letter's script decides.
      if (!latinBase) folded += char;
    } else {
      latinBase = /\p{Script=Latin}/u.test(char);
      folded += char;
    }
  }
  return folded.normalize("NFC");
}

const normalise = (text: string) => foldDiacritics(stripSpecialCharacters(text)).toLowerCase();

const escapeRegExp = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** Whole word: not touching another letter, mark or number on either side (`\b` is ASCII-only). */
const wholeWord = (keyword: string) =>
  new RegExp(`(?<!${WORD_CHAR})${escapeRegExp(keyword)}(?!${WORD_CHAR})`, "iu");

/** The first keyword, in the campaign's order, that the comment contains. */
export function matchKeywords(
  commentText: string,
  keywords: string[],
  wholeWordMatch: boolean = true
): KeywordMatchResult {
  if (!commentText || keywords.length === 0) return { ...NO_MATCH };

  const comment = normalise(commentText);
  if (!comment) return { ...NO_MATCH };

  for (const keyword of keywords) {
    const wanted = normalise(keyword);
    if (!wanted) continue;
    const found = wholeWordMatch ? wholeWord(wanted).test(comment) : comment.includes(wanted);
    if (found) return { matched: true, matchedKeyword: keyword };
  }
  return { ...NO_MATCH };
}
