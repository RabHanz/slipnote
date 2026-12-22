/**
 * Smart public replies: the answer under someone's comment, written for them.
 * Short (about 12 words), about the post, a light pointer to the DM, their
 * first name only when the username plainly carries one, and never the same
 * words twice on a post. Gemini Flash by default, like the smart DMs; any
 * failure falls back to the campaign's own rotation.
 */
import { postForPrompt, type PostContext } from "@/lib/posts/brief";
import { callSmartModel, resolveProvider, type ModelUsage } from "@/lib/smart/llm";
import { sameWords } from "@/lib/utils/same-words";
import { conductProblem, ENGLISH_JSON, englishOf, LANGUAGE_CHECK, LANGUAGE_RULES, wordsIn, type EnglishCopy } from "@/lib/smart/conduct";
import { KNOWN_PERSON_RULES } from "@/lib/smart/learn";
import { POST_RULES, type ThreadLine } from "@/lib/smart/post-rules";
import { toneProblem, voiceChecks, VOICE_RULES, type VoiceChecks } from "@/lib/smart/voice";
export { toneProblem };

export const MAX_REPLY_WORDS = 24; // "1-2 short lines"

export const PUBLIC_REPLY_SYSTEM = `You write the public reply an Instagram account posts under a comment, after it has sent the commenter a DM.
- Mention what the post is about in a few words and point lightly to the DM (for example "it's in your DMs").
- Never reuse or closely copy any of the replies listed as already used. No hashtags, no links.
${VOICE_RULES}
${POST_RULES}
${LANGUAGE_RULES}
${LANGUAGE_CHECK}
Answer with JSON only: {"reply": "...", ${ENGLISH_JSON}}`;

const SCHEMA = { type: "object", properties: { reply: { type: "string" }, messageEnglish: { type: ["string", "null"] }, replyEnglish: { type: ["string", "null"] } }, required: ["reply"] };
const GEMINI_SCHEMA = { type: "OBJECT", properties: { reply: { type: "STRING" }, messageEnglish: { type: "STRING", nullable: true }, replyEnglish: { type: "STRING", nullable: true } }, required: ["reply"] };

export type PublicReplyInput = {
  username: string | null | undefined;
  commentText: string;
  /** The post the comment is on: what it shows and says (lib/posts/brief-store.ts). */
  post: PostContext | null;
  /** When the comment is a reply: the thread it sits in, oldest first. */
  thread?: ThreadLine[] | null;
  brandVoice: string | null | undefined;
  /** The account's display name: its words are the product's name in the tone check. */
  accountName?: string | null;
  /** What the person record holds about the commenter (lib/person/context.ts publicBrief). */
  personBrief?: string | null;
  /** Everything the account already told this person: never said to them again. */
  said?: string[];
  used: string[];
  onUsage?: (usage: ModelUsage) => void;
};

const norm = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N} ]/gu, "").replace(/\s+/g, " ").trim();

/** The model's reply, if it keeps the rules; null otherwise. */
export function checkReply(raw: string, used: string[], comment = "", checks: Partial<VoiceChecks> = {}, said: string[] = []): string | null {
  let reply: string;
  let english: EnglishCopy;
  try {
    const answer = JSON.parse(raw.slice(raw.indexOf("{"), raw.lastIndexOf("}") + 1)) as { reply?: unknown; messageEnglish?: unknown; replyEnglish?: unknown };
    reply = String(answer.reply ?? "");
    english = englishOf(answer);
  } catch {
    return null;
  }
  reply = reply.replace(/\s+/g, " ").trim().replace(/^["']|["']$/g, "");
  if (!reply || /https?:|www\.|#/i.test(reply)) return null;
  if (wordsIn(reply) > MAX_REPLY_WORDS) return null;
  if (used.some((u) => norm(u) === norm(reply))) return null;
  if (toneProblem(reply, used, comment, checks, english) || conductProblem(reply, said, english.reply)) return null;
  return reply;
}

/** A rotation message the post has not had yet; once all were used, one this person (`said`) has not had; then any. */
export function pickFallback(pool: string[], used: string[], said: string[] = [], random: () => number = Math.random): string | null {
  if (pool.length === 0) return null;
  const without = (lines: string[]) => {
    const had = new Set(lines.map(norm));
    return pool.filter((p) => !had.has(norm(p)));
  };
  const from = [without([...used, ...said]), without(said), pool].find((p) => p.length > 0)!;
  return from[Math.floor(random() * from.length)] ?? null;
}

export async function writePublicReply(input: PublicReplyInput, call = callSmartModel): Promise<string | null> {
  const system = [
    PUBLIC_REPLY_SYSTEM,
    `Account voice: ${input.brandVoice?.trim() || "friendly, calm, plain-spoken"}`,
    ...(input.personBrief ? [KNOWN_PERSON_RULES, `THE HISTORY:\n${input.personBrief}`] : []),
    `Already used on this post: ${input.used.length ? input.used.map((u) => `"${u}"`).join("; ") : "none"}`,
  ].join("\n");
  const user = JSON.stringify({
    comment: input.commentText.slice(0, 300),
    from: input.username ?? null,
    post: postForPrompt(input.post),
    ...(input.thread?.length ? { thread: input.thread } : {}),
  });
  try {
    const raw = await call({ provider: resolveProvider(null), system, user, schema: SCHEMA, geminiSchema: GEMINI_SCHEMA, timeoutMs: 8_000, onUsage: input.onUsage });
    const reply = checkReply(raw, input.used, input.commentText, voiceChecks(input.brandVoice, input.accountName), input.said);
    return reply && input.said?.some((s) => sameWords(s, reply) >= 0.6) ? null : reply;
  } catch {
    return null;
  }
}
