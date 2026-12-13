/**
 * Free-to-paid switch for a campaign. While the free window is open the DM
 * sends the free resource, with {{left}} (claims left) and {{deadline}} filled
 * in so the scarcity it claims is true. Once it closes (date passed or cap
 * reached) the keyword still answers, with paidDmMessage alone: the free
 * links, files and cards are dropped so the free resource never leaks.
 */
export type FreeWindowCampaign = {
  dmMessage: string;
  dmMessageVariants?: string[] | null;
  freeUntil?: Date | string | null;
  freeClaimsCap?: number | null;
  paidDmMessage?: string | null;
};

export function hasFreeWindow(c: FreeWindowCampaign): boolean {
  return Boolean(c.freeUntil) || c.freeClaimsCap != null;
}

export function isFreeWindowOpen(c: FreeWindowCampaign, sent: number, now: Date = new Date()): boolean {
  if (c.freeUntil && now >= new Date(c.freeUntil)) return false;
  if (c.freeClaimsCap != null && sent >= c.freeClaimsCap) return false;
  return true;
}

// shortcut: the date is written in UTC; a commenter's own zone is unknown to us.
export function formatDeadline(d: Date | string): string {
  return new Date(d).toLocaleDateString("en-GB", { day: "numeric", month: "long", timeZone: "UTC" });
}

export function applyFreeWindow<T extends FreeWindowCampaign>(c: T, sent: number, now: Date = new Date()): T {
  if (!hasFreeWindow(c)) return c;
  const paid = c.paidDmMessage?.trim();
  // Closed with no paid message saved: keep answering with the free one rather than go silent.
  if (paid && !isFreeWindowOpen(c, sent, now)) {
    return { ...c, dmMessage: paid, dmMessageVariants: [], trackedLinks: [], dmAttachments: [], dmCards: [] } as T;
  }
  const left = c.freeClaimsCap != null ? String(Math.max(0, c.freeClaimsCap - sent)) : "";
  const deadline = c.freeUntil ? formatDeadline(c.freeUntil) : "";
  const fill = (m: string) => m.replace(/\{\{\s*left\s*\}\}/gi, left).replace(/\{\{\s*deadline\s*\}\}/gi, deadline);
  return { ...c, dmMessage: fill(c.dmMessage), dmMessageVariants: (c.dmMessageVariants ?? []).map(fill) } as T;
}
