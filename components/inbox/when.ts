/** Parses an ISO time; null for a missing or unreadable one. */
function parse(iso: string | null): Date | null {
  if (!iso) return null;
  const at = new Date(iso);
  return Number.isNaN(at.getTime()) ? null : at;
}

/** "3:05 PM", for a row under its day's heading; empty when there is no time. */
export function clockTime(iso: string | null): string {
  return parse(iso)?.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" }) ?? "";
}

/** "3:05 PM" for today, "Dec 12, 3:05 PM" before that. */
export function dayAndTime(iso: string | null): string {
  const at = parse(iso);
  if (!at || at.toDateString() === new Date().toDateString()) return clockTime(iso);
  return `${at.toLocaleDateString(undefined, { month: "short", day: "numeric" })}, ${clockTime(iso)}`;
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
