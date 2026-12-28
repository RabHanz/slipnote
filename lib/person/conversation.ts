/**
 * One person's story as the owner reads it: every touch in order, whichever
 * channel, whoever typed it, and under each of our lines why it says what it
 * says. Pure: personView (record.ts) loads the rows, the person's page and the
 * agents show these.
 */
export type Touch = {
  id: string;
  at: Date;
  who: "them" | "us" | "step";
  where: "comment" | "dm" | "story" | null;
  /** What was said; for a step, what happened ("opened the link"). */
  words: string;
  /** Ours, typed in Instagram or the inbox by a person. */
  byHand?: boolean;
  post: string | null;
  account: string | null;
  /** A reply that is not out: held for the owner, or refused by Instagram. */
  waiting?: { status: string; note: string | null };
  why?: Why;
};
export type Why = { line: string | null; remembered: string[]; moments: number; knowledge: string[]; note: string | null };

type Data = Record<string, unknown>;
type EventIn = { id: string; type: string; occurredAt: Date; actor: string; instagramAccountId: string | null; mediaPermalink: string | null; data: unknown };
type ReplyIn = { commentId: string; publicReply: string | null; status: string; note: string | null; evidence: unknown };

const str = (v: unknown) => (typeof v === "string" ? v : "");
const list = (v: unknown) => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : []);

/** What happened, for the touches that carry no words. Anything not named here is plumbing and is left out. */
function step(type: string, d: Data): string | null {
  switch (type) {
    case "dm.sent":
      return str(d.step) && d.step !== "first" ? "got the next message of the campaign" : "got the campaign's DM";
    case "dm.failed":
      return "a DM to them failed";
    case "button.tapped":
      return "tapped the button in the DM";
    case "link.clicked":
      return "opened the link";
    case "follow.confirmed":
      return "follows you";
    case "follow.missing":
      return "was asked to follow first";
    case "lead.captured":
      return `gave their ${str(d.kind) || "email"}`;
    case "conversion.recorded":
      return d.kind === "purchase" ? "bought" : `became a ${str(d.kind) || "lead"}`;
    case "conversion.refunded":
      return "got a refund";
    case "escalation.opened":
      return "needed your answer";
    case "person.merged":
      return "was matched to someone you already knew";
    default:
      return null;
  }
}

export function conversationOf(input: { events: EventIn[]; replies: ReplyIn[]; memory: Array<{ id: string; statement: string }>; accounts: Record<string, string> }): Touch[] {
  const statement = new Map(input.memory.map((m) => [m.id, m.statement]));
  const replyTo = new Map(input.replies.map((r) => [r.commentId, r]));
  // A reply's event names its delivery row; the match before it names the comment.
  const commentOfLog = new Map(
    input.events.filter((e) => e.type === "comment.matched").map((e) => [str((e.data as Data | null)?.dm_log_id), str((e.data as Data | null)?.comment_id)])
  );
  const whyOf = (evidence: unknown, note: string | null): Why | undefined => {
    const e = (evidence ?? null) as Data | null;
    if (!e && !note) return undefined;
    return {
      line: str(e?.why) || null,
      remembered: list(e?.memory).map((id) => statement.get(id)).filter((s): s is string => Boolean(s)),
      moments: list(e?.events).length,
      knowledge: [...new Set(list(e?.knowledge))],
      note,
    };
  };

  const events = [...input.events].sort((a, b) => a.occurredAt.getTime() - b.occurredAt.getTime());
  const answered = new Set(events.filter((e) => e.type === "reply.sent").map((e) => commentOfLog.get(str((e.data as Data | null)?.dm_log_id))));
  const out: Touch[] = [];
  for (const e of events) {
    const d = (e.data ?? {}) as Data;
    const base = { id: e.id, at: e.occurredAt, post: e.mediaPermalink, account: e.instagramAccountId ? (input.accounts[e.instagramAccountId] ?? null) : null };
    if (e.type === "comment.received") {
      out.push({ ...base, who: "them", where: "comment", words: str(d.comment_text) });
      const reply = replyTo.get(str(d.comment_id));
      if (reply && !answered.has(str(d.comment_id)) && reply.publicReply && ["PENDING_APPROVAL", "FAILED"].includes(reply.status)) {
        out.push({ ...base, id: `${e.id}:reply`, who: "us", where: "comment", words: reply.publicReply, waiting: { status: reply.status, note: reply.note }, why: whyOf(reply.evidence, null) });
      }
    } else if (e.type === "reply.sent") {
      const reply = replyTo.get(commentOfLog.get(str(d.dm_log_id)) ?? "");
      out.push({ ...base, who: "us", where: "comment", words: str(d.text), byHand: d.by === "owner", why: reply ? whyOf(reply.evidence, reply.note) : undefined });
    } else if (e.type === "message.received" || e.type === "message.sent") {
      const ours = e.type === "message.sent";
      const what = d.unsent ? "(took this message back)" : str(d.text) || (d.attachment || d.kind === "story_mention" ? "" : "(no words)");
      const sent = d.kind === "story_mention" ? "Mentioned you in their story" : d.attachment ? `Sent ${str(d.attachment).startsWith("ig_") ? "a post" : "an attachment"}${what ? ": " : ""}` : "";
      out.push({
        ...base,
        who: ours ? "us" : "them",
        where: str(d.kind).startsWith("story") ? "story" : "dm",
        words: `${sent}${what.slice(0, 600)}`,
        ...(ours ? { byHand: d.by === "owner", why: d.built_on ? whyOf(d.built_on, null) : undefined } : {}),
      });
    } else {
      const words = step(e.type, d);
      const last = out[out.length - 1];
      // The same link opened three times in a row is one line.
      if (words && !(last?.who === "step" && last.words === words)) out.push({ ...base, who: "step", where: null, words });
    }
  }
  return out;
}
