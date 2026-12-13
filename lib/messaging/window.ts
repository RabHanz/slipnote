/**
 * Instagram's standard messaging window: a business may message a person only
 * within 24 hours of that person's last message to it (Meta, "Send Messages",
 * fetched 28 Nov 2026). Everything that sends outside a direct reply to an
 * inbound event checks this first.
 */
export const MESSAGING_WINDOW_MS = 24 * 60 * 60 * 1000;

export interface WindowState {
  open: boolean;
  /** ISO time of the person's last message, or null if none is known. */
  lastInboundAt: string | null;
  /** ISO time the window closes, or null if it was never opened. */
  closesAt: string | null;
  msLeft: number;
}

export function windowFromLastInbound(
  lastInbound: Date | string | null | undefined,
  now: number = Date.now()
): WindowState {
  const at = lastInbound ? new Date(lastInbound).getTime() : NaN;
  if (Number.isNaN(at)) {
    return { open: false, lastInboundAt: null, closesAt: null, msLeft: 0 };
  }
  const closes = at + MESSAGING_WINDOW_MS;
  const msLeft = Math.max(0, closes - now);
  return {
    open: msLeft > 0,
    lastInboundAt: new Date(at).toISOString(),
    closesAt: new Date(closes).toISOString(),
    msLeft,
  };
}

/**
 * Window state from a thread's messages. Meta returns only the 20 newest, so a
 * thread whose last inbound message is older than those reads as closed, which
 * is the safe answer.
 */
export function windowFromMessages(
  messages: { fromMe: boolean; createdTime: string | null }[],
  now: number = Date.now()
): WindowState {
  let latest: number | null = null;
  for (const m of messages) {
    if (m.fromMe || !m.createdTime) continue;
    const t = new Date(m.createdTime).getTime();
    if (!Number.isNaN(t) && (latest === null || t > latest)) latest = t;
  }
  return windowFromLastInbound(latest === null ? null : new Date(latest), now);
}

/** "5 h 12 min" / "8 min" — plain, for a non-technical reader. */
export function formatTimeLeft(ms: number): string {
  const totalMin = Math.max(0, Math.floor(ms / 60_000));
  const h = Math.floor(totalMin / 60);
  const m = totalMin % 60;
  if (h === 0) return `${m} min`;
  return m === 0 ? `${h} h` : `${h} h ${m} min`;
}
