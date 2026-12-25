import type { InstagramMessage } from "@/lib/meta/client";
import { Prisma } from "@/app/generated/prisma/client";
import { prisma } from "@/lib/db/client";
import { contentFromGraph, contentFromWebhook, mergeContent, type MessageContent } from "./content";

type Recorded = { message?: { text?: string }; reaction?: string };
type Reaction = { action?: string; emoji?: string; reaction?: string };

/**
 * The stored webhooks behind these messages, by message id. Kept to one
 * Instagram account (the payload's own entry id) and to deliveries since the
 * oldest of the messages, so the scan stays small. Never throws: without a
 * record the thread still opens with what Instagram said.
 * shortcut: no index on the message id; add one if a month of webhooks passes 100k rows.
 */
async function recorded(instagramId: string, messages: InstagramMessage[]): Promise<Map<string, Recorded>> {
  const ids = messages.map((m) => m.id).filter(Boolean);
  const times = messages.map((m) => Date.parse(m.created_time ?? "")).filter((t) => !Number.isNaN(t));
  if (ids.length === 0 || times.length === 0) return new Map();
  const since = new Date(Math.min(...times) - 60_000);
  try {
    const found = await prisma.$queryRaw<{ mid: string; message: Recorded["message"] | null; reaction: Reaction | null }[]>(Prisma.sql`
      SELECT COALESCE(item->'message'->>'mid', item->'reaction'->>'mid') AS mid, item->'message' AS message, item->'reaction' AS reaction
      FROM "WebhookEvent" w
      CROSS JOIN LATERAL jsonb_path_query(w.payload, '$.entry[*]') AS entry
      CROSS JOIN LATERAL jsonb_path_query(entry, '$.messaging[*]') AS item
      WHERE w."createdAt" >= ${since}
        AND entry->>'id' = ${instagramId}
        AND COALESCE(item->'message'->>'mid', item->'reaction'->>'mid') IN (${Prisma.join(ids)})
      ORDER BY w."createdAt"`);
    const byId = new Map<string, Recorded>();
    for (const { mid, message, reaction } of found) {
      const known = byId.get(mid) ?? {};
      if (message) known.message = message;
      if (reaction) known.reaction = reaction.action === "unreact" ? undefined : reactionMark(reaction);
      byId.set(mid, known);
    }
    return byId;
  } catch (error) {
    console.warn("[Conversations] Stored webhooks could not be read:", error instanceof Error ? error.message : error);
    return new Map();
  }
}

const reactionMark = (r: Reaction) => r.emoji ?? (r.reaction === "love" ? "\u2764\ufe0f" : r.reaction);

export interface DescribedMessage {
  text: string;
  content?: MessageContent;
  /** An emoji somebody put on it. */
  reaction?: string;
}

/** What each message says and holds. A message with neither is "unavailable", so no bubble is ever blank. */
export async function describeMessages(
  instagramId: string,
  messages: InstagramMessage[]
): Promise<DescribedMessage[]> {
  const record = await recorded(instagramId, messages);
  return messages.map((message) => {
    const hook = record.get(message.id);
    const text = message.message || hook?.message?.text || "";
    const content = mergeContent(contentFromGraph(message), contentFromWebhook(hook?.message));
    const given = message.reactions?.data?.[0];
    const reaction = (given && reactionMark(given)) ?? hook?.reaction;
    return {
      text,
      ...(content ? { content } : text ? {} : { content: { kind: "unavailable" as const } }),
      ...(reaction ? { reaction } : {}),
    };
  });
}
