import { describe, it, expect } from "vitest";
import {
  formatTimeLeft,
  windowFromLastInbound,
  windowFromMessages,
} from "@/lib/messaging/window";

const now = new Date("2026-11-28T12:00:00Z").getTime();

describe("messaging window", () => {
  it("is open for 24 hours after the person's last message", () => {
    const w = windowFromLastInbound("2026-11-28T02:00:00Z", now);
    expect(w.open).toBe(true);
    expect(w.msLeft).toBe(14 * 3600_000);
    expect(w.closesAt).toBe("2026-11-29T02:00:00.000Z");
  });

  it("is closed after 24 hours, and when they never wrote", () => {
    expect(windowFromLastInbound("2026-11-27T11:59:00Z", now).open).toBe(false);
    expect(windowFromLastInbound(null, now)).toMatchObject({ open: false, closesAt: null });
  });

  it("only counts messages they sent, not ours", () => {
    const w = windowFromMessages(
      [
        { fromMe: false, createdTime: "2026-11-26T10:00:00Z" },
        { fromMe: true, createdTime: "2026-11-28T11:00:00Z" },
      ],
      now
    );
    expect(w.open).toBe(false);
    expect(
      windowFromMessages([{ fromMe: false, createdTime: "2026-11-28T11:00:00Z" }], now).open
    ).toBe(true);
  });

  it("formats time left plainly", () => {
    expect(formatTimeLeft(5 * 3600_000 + 12 * 60_000)).toBe("5 h 12 min");
    expect(formatTimeLeft(8 * 60_000 + 30_000)).toBe("8 min");
    expect(formatTimeLeft(3 * 3600_000)).toBe("3 h");
  });
});
