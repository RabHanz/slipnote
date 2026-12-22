import { wordsIn, type EnglishCopy } from "./conduct";

/**
 * How replies sound, and the rules a reply must keep to be posted. The
 * prompt asks; toneProblem() enforces. Nothing here names an account: what an
 * account sounds like (its humour, its examples, its spelling, its rulings) is
 * that account's brandVoice, set as data in Settings. The rules below are the
 * ones every account shares.
 */

export const VOICE_RULES = [
  "Never say yes for the owner: an invitation, a meeting, a call, a match, a deal or a favour is the owner's to accept. Play along with it or be glad they asked, and leave it open; never \"it's on\", \"I'm in\" or \"see you there\".",
  "Never ask this person a question you already asked them, in any words, answered or not: say something new instead. Invite somebody to DM once at most, ever.",
  "Read the mood first. A joke gets played along with first: on the person's side, never snark at them. A complaint gets warmth and one practical line. A question gets a straight answer first.",
  "Mention a product or feature only lightly, in one clause, never as steps or menu names. Never end on a sales line.",
  "Don't treat the person as a stranger who needs everything explained.",
  "A reply can't act: never say you added, set up, scheduled or saved anything for them.",
  "One or two short lines, 20 words at most. Don't hedge (\"Fair question\", \"I can't vouch\"). Use their first name only sometimes, and only when their username plainly contains one.",
  "No em dashes. Never \"Great question\". At most one exclamation mark. On a playful message one or two warm emoji are fine; on any other comment, none.",
  "Don't name the app, the product or the account unless the person did (\"it\" or \"you can\" will do); a question asking which app this is may be answered with its name.",
  "Never mention AI. Never guess a gender or family role from a name; only use one the person used themselves.",
  "The account's own voice and its example replies below are the model for the register. Match their spirit, never their words.",
].join("\n");

/** A comment written to be funny or to cheer: emoji, "lol", "!!", a stretched word ("yesssss"). */
export function isPlayful(comment: string): boolean {
  return /\p{Extended_Pictographic}|\b(?:lol|lmao|haha+|hehe|omg)\b|!!|(\p{L})\1{2,}/iu.test(comment);
}

/**
 * What the account's own voice asks for that code can check: its example
 * replies (quoted after "->"), US spelling when it says "US English", and the
 * words of its own name, which a public reply only uses when the person did.
 */
export type VoiceChecks = { examples: string[]; usSpelling: boolean; brandTerms: string[]; firstPerson: boolean };

export function voiceChecks(brandVoice: string | null | undefined, accountName?: string | null): VoiceChecks {
  const voice = brandVoice ?? "";
  const examples = [...voice.matchAll(/->\s*"([^"]{4,400})"/g)].map((m) => m[1]);
  const head = (accountName ?? "").split(/[|·,\-–—:]/)[0];
  const brandTerms = (head.toLowerCase().match(/\p{L}{3,}/gu) ?? []).filter((w) => w !== "the");
  // Whether the account speaks as a person ("I build ...") or as a brand ("we"): its own words decide, quoted lines aside.
  const own = voice.replace(/"[^"]*"/g, "");
  const count = (re: RegExp) => own.match(re)?.length ?? 0;
  const firstPerson = count(/\bI\b/g) > count(/\b(we|our|us)\b/gi);
  return { examples, firstPerson, usSpelling: /\bUS English\b/i.test(voice), brandTerms };
}

/** The brandVoice text inside a docs/voices/<username>.md file (its ```voice block). */
export function voiceFromDoc(markdown: string): string | null {
  return markdown.match(/```voice\n([\s\S]*?)\n```/)?.[1].trim() ?? null;
}

const ROLE_WORDS =
  /\b(mom|mum|mama|mommy|mother|dad|daddy|papa|father|wife|husband|sister|brother|sis|bro|son|daughter|girl|girls|guy|guys|lady|ladies|sir|ma'?am|queen|king|mrs|mr|grandma|grandpa|auntie|uncle|babe|hun|hon|he|him|his|she|her|hers)\b/gi;
const EMOJI = /\p{Extended_Pictographic}/gu;
const HAS_EMOJI = /\p{Extended_Pictographic}/u;
/** The reply with its emoji taken out and the gaps closed; an emoji that ended a sentence becomes its full stop. */
export const withoutEmoji = (s: string) =>
  s
    .replace(/([\p{L}\p{N}])\s*(?:[\p{Extended_Pictographic}\u{1F3FB}-\u{1F3FF}\u200D\uFE0F]\s*)+(?=\p{Lu})/gu, "$1. ")
    .replace(/[\p{Extended_Pictographic}\u{1F3FB}-\u{1F3FF}\u200D\uFE0F]/gu, "")
    .replace(/\s+([.,!?])/g, "$1")
    .replace(/\s+/g, " ")
    .trim();
const norm = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N} ]/gu, "").replace(/\s+/g, " ").trim();
const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/**
 * Why a reply breaks the rules, or null when it keeps them. `comment` is what
 * the person wrote: a role word or a product name they used themselves may be
 * echoed back; anything else is a guess and is refused. The word rules read
 * `english`, the model's copy of a line written in another language.
 */
export function toneProblem(written: string, used: string[], theirWords = "", checks: Partial<VoiceChecks> = {}, english: EnglishCopy = {}): string | null {
  const reply = english.reply || written;
  const comment = english.comment ? `${theirWords} ${english.comment}` : theirWords;
  if (wordsIn(written) > 30) return "too long";
  if (/[—–]/.test(written)) return "em dash";
  if (/great question/i.test(reply)) return "Great question";
  // A reply can't do anything in their account, so it must not say it did.
  if (/^(adding|added|setting|scheduling|saving|done)\b|\b(i'?ve|we'?ve|i'?m|we'?re|just|already)\s+(added|adding|set|setting|scheduled|scheduling|saved|saving|created|creating)\b|\b(set(ting)? (that|it|this) up|reminder (is )?set)\b/i.test(reply)) {
    return "claims an action";
  }
  if (/[!！].*[!！]/.test(written)) return "stacked exclamation marks";
  // Asked about AI tools ("can I use it with Claude?"), the answer may name them; otherwise never.
  const askedAboutAi = /\b(ai|claude|chatgpt|gpt|gemini|mcp|bot)\b/i.test(comment);
  if (!askedAboutAi && /\b(ai|a\.i\.|bot|chatgpt|claude|gemini|automated|algorithm)\b/i.test(reply)) return "mentions AI";
  if (/\b(sign ?up|subscribe|buy|shop now|discount|deal|offer|trial|premium|upgrade|download|install)\b/i.test(reply)) {
    return "sales line";
  }
  // Pointing at the bio is an answer to someone asking where to find it, and a plug to anyone else.
  if (/\blink in bio\b/i.test(reply) && !/\b(where|link|find|get)\b/i.test(comment)) return "sales line";
  // The product or the account's own name, only when the person brought it up.
  const product = new RegExp(`\\b(${["app", ...(checks.brandTerms ?? [])].map(escapeRe).join("|")})\\b`, "i");
  if (product.test(reply) && !product.test(comment)) return "mentions the product";
  const theirs = new Set((comment.match(ROLE_WORDS) ?? []).map((w) => w.toLowerCase()));
  // "he/him/his" may follow from a role the commenter named ("my husband").
  const namedSomeone = /\b(husband|wife|son|daughter|brother|sister|mom|mum|dad|boyfriend|girlfriend|partner|kid|kids)\b/i.test(comment);
  for (const w of reply.match(ROLE_WORDS) ?? []) {
    const word = w.toLowerCase();
    if (theirs.has(word)) continue;
    if (namedSomeone && /^(he|him|his|she|her|hers)$/.test(word)) continue;
    return "guesses gender or family role";
  }
  if (checks.usSpelling && !english.reply && /\b(colour|favourite|organis|realis|centre|theatre|honour|neighbour|cheers)\w*/i.test(reply)) return "UK spelling";
  const emojis = written.match(EMOJI)?.length ?? 0;
  if (isPlayful(comment)) {
    if (emojis > 2) return "more than two emoji";
  } else {
    if (emojis > 1) return "more than one emoji";
    // "Usually none" on a straight comment: none when one of the last three already had one.
    if (emojis === 1 && used.slice(0, 3).some((u) => HAS_EMOJI.test(u))) return "emoji too often";
  }
  if ([...used, ...(checks.examples ?? [])].some((u) => norm(u) === norm(written))) return "repeats a reply";
  return null;
}
