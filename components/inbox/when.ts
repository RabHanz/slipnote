/** Parses an ISO time; null for a missing or unreadable one. */
function parse(iso: string | null): Date | null {
  if (!iso) return null;
  const at = new Date(iso);
  return Number.isNaN(at.getTime()) ? null : at;
}

/** "3:05 PM" for today, "Dec 12" before that; empty when there is no time. */
export function shortTime(iso: string | null): string {
  const at = parse(iso);
  if (!at) return "";
  return at.toDateString() === new Date().toDateString()
    ? at.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" })
    : at.toLocaleDateString(undefined, { month: "short", day: "numeric" });
}

/** "Today", "Yesterday" or "Monday, 1 Dec": the heading for a day in the conversation list. */
export function dayHeading(iso: string | null): string {
  const at = parse(iso);
  if (!at) return "";
  const today = new Date();
  const yesterday = new Date(today);
  yesterday.setDate(today.getDate() - 1);
  if (at.toDateString() === today.toDateString()) return "Today";
  if (at.toDateString() === yesterday.toDateString()) return "Yesterday";
  return at.toLocaleDateString(undefined, { weekday: "long", day: "numeric", month: "short" });
}
