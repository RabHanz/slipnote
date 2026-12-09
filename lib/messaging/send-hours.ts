/**
 * Send hours: follow-ups go out only between two hours of the day, in a time
 * zone the owner picks (ManyChat's Smart Delay "continue only between").
 * Instagram gives no time zone for a person, so this is the owner's audience's.
 */

export type SendHours = { start: number; end: number; tz: string };

/** The hour (0-23) at this instant in this time zone; an unknown zone falls back to UTC. */
export function hourIn(tz: string, atMs: number): number {
  try {
    const h = new Intl.DateTimeFormat("en-GB", { timeZone: tz, hour: "numeric", hourCycle: "h23" }).format(atMs);
    return Number(h) % 24;
  } catch {
    return new Date(atMs).getUTCHours();
  }
}

/** start < end: the same day (9 to 21). start > end: across midnight (20 to 2). start == end: always. */
export function inHours(hours: SendHours, atMs: number): boolean {
  const h = hourIn(hours.tz, atMs);
  if (hours.start === hours.end) return true;
  return hours.start < hours.end ? h >= hours.start && h < hours.end : h >= hours.start || h < hours.end;
}

const STEP_MS = 15 * 60_000;

/** How long to wait from atMs until the hours open (0 = now is fine). Steps of 15 minutes, so DST and half-hour zones hold. */
export function msUntilAllowed(hours: SendHours, atMs: number): number {
  if (inHours(hours, atMs)) return 0;
  const startOfStep = atMs - (atMs % STEP_MS);
  for (let t = startOfStep + STEP_MS; t <= atMs + 24 * 60 * 60_000; t += STEP_MS) {
    if (inHours(hours, t)) return t - atMs;
  }
  return 0;
}

/** The campaign's hours, or null when it has none. */
export function sendHoursOf(a: { sendHoursStart: number | null; sendHoursEnd: number | null; sendHoursTz: string | null }): SendHours | null {
  if (a.sendHoursStart === null || a.sendHoursEnd === null) return null;
  return { start: a.sendHoursStart, end: a.sendHoursEnd, tz: a.sendHoursTz || "UTC" };
}
