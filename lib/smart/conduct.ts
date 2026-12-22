import { sameWords } from "@/lib/utils/same-words";

/**
 * What a reply may not do whatever it says, in public and in a DM alike:
 * accept something for the owner, ask one person the same thing twice, or
 * invite them to DM a second time. And which language it is written in.
 *
 * The word rules read English, so a reply in another language comes with the
 * model's own English copy and is held to the same rules through it.
 */
export type EnglishCopy = { reply?: string | null; comment?: string | null };

export const LANGUAGE_RULES = `Language: answer in the language and the script of the message in front of you: Spanish gets Spanish, Urdu in Latin letters gets Urdu in Latin letters, Arabic gets Arabic, and a mix gets the same easy mix. A keyword, an emoji or a word too short to tell takes the language of their earlier messages, else the language of the post. If the account's own words about how it talks name a language, that one wins over all of this. Write it the way a native speaker would type it: a joke that works in that language, never a translated one. Links, prices, names and the words people comment stay exactly as they are.
messageEnglish and replyEnglish: a faithful English copy of their message and of your reply, each null when it is already in English.`;

/** Said last, right before the answer: a long English prompt pulls a reply into English. */
export const LANGUAGE_CHECK =
  "Before you answer, check the language of the reply: the one they just wrote in (Urdu in Latin letters is not English), or, when they sent only an emoji or a bare word, the one their earlier messages are in. Only the account's own words about language can change that.";

export const ENGLISH_JSON = '"messageEnglish": string or null, "replyEnglish": string or null';

const text = (v: unknown) => (typeof v === "string" && v.trim() ? v.trim() : null);
/** Pure. The English copies in a model answer. */
export const englishOf = (o: { messageEnglish?: unknown; replyEnglish?: unknown }): EnglishCopy => ({ reply: text(o.replyEnglish), comment: text(o.messageEnglish) });

const OTHER_SCRIPT = /[^\P{L}\p{Script=Latin}]/u;
/** Pure. A line in another script with no English copy: no word rule could read it. */
export const unreadable = (line: string, english?: string | null) => OTHER_SCRIPT.test(line) && !english;

const NO_SPACES = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Thai}]/u;
/** Pure. Words in a line, also where the script puts no spaces between them. */
export function wordsIn(line: string): number {
  if (!NO_SPACES.test(line)) return line.split(/\s+/).filter(Boolean).length;
  return [...new Intl.Segmenter(undefined, { granularity: "word" }).segment(line)].filter((s) => s.isWordLike).length;
}

const COMMITS =
  /\b(rematch|match|game|kick-?off|call|meeting|lunch|dinner|coffee)('s| is) on\b|\b(it|that|this)('s| is) (on(?=[.!,]|$)|a (deal|date|yes)\b)|\b(count me in|i'?m (so |totally |definitely )?(in|game)\b(?! (the|a|my|your))|i accept|we accept|challenge accepted|you'?ve got a deal|deal[.!]|you'?re on(?=[.!,]|$)|see you (there|then|at|on (the|mon|tues|wednes|thurs|fri|satur|sun))|let'?s (do it|play|meet|book|schedule|set a (date|time)))|\b(i|we)('ll| will) (be there|come|join|play|bring|attend|show up|do it|make it|meet you|call you)\b/i;
/** Pure. The line says yes to an invitation, a meeting, a match, a deal or a favour, which only the owner can. */
export const commits = (line: string) => COMMITS.test(line);

const INVITES_DM = /\b(dm|message|text|inbox) (me|us)\b|\b(send|drop|shoot|slide|pop)\b[^.!?]{0,25}\b(dms?|message)\b|\b(un|una|ek|aik|mi) dm\b/i;
/** Pure. The line asks them to write in private. */
export const invitesToDm = (line: string) => INVITES_DM.test(line);

/** Pure. The questions in these lines, once each. */
export const questionsIn = (lines: string[]): string[] => [...new Set(lines.flatMap((l) => l.match(/[^.!?؟？\n]+[?？؟]/gu) ?? []).map((q) => q.trim()))];

/** Pure. Why this line may not go to this person, or null. `said` is everything the account already told them. */
export function conductProblem(line: string, said: string[], english?: string | null): string | null {
  const words = english || line;
  if (unreadable(line, english)) return "has no English copy";
  if (commits(words)) return "accepts something for the owner";
  if (invitesToDm(words) && said.some(invitesToDm)) return "invites them to DM again";
  const asked = questionsIn(said);
  if (questionsIn([line]).some((q) => asked.some((a) => sameWords(q, a) >= 0.5))) return "asks them the same question again";
  return null;
}
