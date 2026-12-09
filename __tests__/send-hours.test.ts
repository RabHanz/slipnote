/** Send hours: follow-ups wait for the owner's hours, across midnight and time zones. */

import { describe, expect, it } from "vitest";
import { hourIn, inHours, msUntilAllowed, sendHoursOf } from "../lib/messaging/send-hours";

const at = (iso: string) => Date.parse(iso);
const MIN = 60_000;

describe("send hours", () => {
  it("reads the hour in the chosen zone", () => {
    expect(hourIn("Asia/Karachi", at("2026-12-09T04:00:00Z"))).toBe(9);
    expect(hourIn("Europe/London", at("2026-12-09T04:00:00Z"))).toBe(4);
    expect(hourIn("Not/AZone", at("2026-12-09T04:00:00Z"))).toBe(4);
  });

  it("same-day and overnight ranges", () => {
    const day = { start: 9, end: 21, tz: "UTC" };
    expect(inHours(day, at("2026-12-09T09:00:00Z"))).toBe(true);
    expect(inHours(day, at("2026-12-09T21:00:00Z"))).toBe(false);
    const night = { start: 20, end: 2, tz: "UTC" };
    expect(inHours(night, at("2026-12-09T23:30:00Z"))).toBe(true);
    expect(inHours(night, at("2026-12-09T03:00:00Z"))).toBe(false);
    expect(inHours({ start: 5, end: 5, tz: "UTC" }, at("2026-12-09T03:00:00Z"))).toBe(true);
  });

  it("waits until the hours open, and not at all inside them", () => {
    const day = { start: 9, end: 21, tz: "UTC" };
    expect(msUntilAllowed(day, at("2026-12-09T10:00:00Z"))).toBe(0);
    expect(msUntilAllowed(day, at("2026-12-09T07:10:00Z"))).toBe(110 * MIN);
    expect(msUntilAllowed(day, at("2026-12-09T22:00:00Z"))).toBe(11 * 60 * MIN);
    // 9:00 in Karachi is 04:00 UTC
    expect(msUntilAllowed({ start: 9, end: 21, tz: "Asia/Karachi" }, at("2026-12-09T02:00:00Z"))).toBe(120 * MIN);
  });

  it("no hours on the campaign means any time", () => {
    expect(sendHoursOf({ sendHoursStart: null, sendHoursEnd: 21, sendHoursTz: null })).toBeNull();
    expect(sendHoursOf({ sendHoursStart: 9, sendHoursEnd: 21, sendHoursTz: null })).toEqual({ start: 9, end: 21, tz: "UTC" });
  });
});
