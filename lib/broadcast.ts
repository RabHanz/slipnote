/**
 * Who a broadcast may reach. Meta allows automated messages only inside the
 * 24-hour window after a person's last message (Instagram API "Send messages";
 * the 7-day Human Agent tag is for a person answering by hand, not for
 * broadcasts), so everyone else is skipped, as are people paused for a
 * hand-written conversation.
 */
import { MESSAGING_WINDOW_MS } from "@/lib/messaging/window";

export const BROADCAST_MAX = 500;
// Leave room for the send itself: a window closing mid-broadcast rejects the send.
const SAFETY_MS = 10 * 60 * 1000;

export type BroadcastContact = {
  igsid: string;
  lastInboundAt: Date | null;
  automationPaused: boolean;
  tags: string[];
};

export function splitAudience<T extends BroadcastContact>(
  contacts: T[],
  tag: string | null,
  now: number = Date.now()
): { send: T[]; skipped: number } {
  const tagged = tag ? contacts.filter((c) => c.tags.includes(tag.toLowerCase())) : contacts;
  const send = tagged
    .filter(
      (c) =>
        !c.automationPaused &&
        c.lastInboundAt !== null &&
        now - c.lastInboundAt.getTime() < MESSAGING_WINDOW_MS - SAFETY_MS
    )
    .slice(0, BROADCAST_MAX);
  return { send, skipped: tagged.length - send.length };
}
