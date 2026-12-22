import { invitesToDm } from "./conduct";
import type { SmartCategory } from "./decide";

/**
 * The last resort for a genuine comment: when the model's own words broke a
 * rule every time, one of these goes out instead of silence (owner, 22 Dec
 * 2026: "I have had comments on my reels and they weren't replied back to").
 * Plain enough for any account, with no claim, name, emoji or promise in them.
 */
const LINES = {
  question: [
    "Happy to help with that. Send me a DM and you'll get a proper answer.",
    "That deserves more than a one-liner. Send me a DM and we'll go through it.",
    "Send me a DM about this one, it's easier to answer there.",
  ],
  /** A question from someone who was already invited to DM. */
  asked: ["Thank you for asking.", "Thanks for asking, I'm glad you did."],
  unhappy: ["Fair, and thanks for saying it straight.", "I hear you. Thanks for telling me.", "Thanks for being honest about it, it helps."],
  reaction: ["Right back at you.", "Thank you, that made me smile.", "Appreciate you stopping by.", "Thanks for the love on this one."],
  chat: [
    "Thank you for this, it made me smile.",
    "Glad you're here, thanks for writing.",
    "Thanks for taking the time to say that.",
    "Really appreciate you, thank you.",
  ],
} as const;

const UNHAPPY =
  /😡|😠|🤬|👎|🙄|😒|💩|\b(bad|worst|hate|broken|useless|boring|annoying|disappoint\w*|wrong|terrible|awful|overrated|cringe|doesn'?t work|didn'?t work|not working|stop posting)\b/iu;
const HAS_WORDS = /[\p{L}\p{N}]/u;
const norm = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N} ]/gu, "").trim();

/** A line for this kind of comment that was not said lately; when all were, the one said longest ago. `recent` is newest first. */
export function safeLine(comment: string, category: SmartCategory, recent: string[] = []): string {
  const kind = category === "question" ? (recent.some(invitesToDm) ? "asked" : "question") : UNHAPPY.test(comment) ? "unhappy" : HAS_WORDS.test(comment) ? "chat" : "reaction";
  const said = recent.map(norm);
  const lastSaid = (line: string) => {
    const at = said.indexOf(norm(line));
    return at === -1 ? Infinity : at;
  };
  return LINES[kind].reduce<string>((best, line) => (lastSaid(line) > lastSaid(best) ? line : best), LINES[kind][0]);
}
