import { describe, expect, it } from "vitest";
import { applyFreeWindow, isFreeWindowOpen } from "../lib/free-window";

const now = new Date("2026-12-01T10:00:00Z");
const base = {
  dmMessage: "Free guide until {{deadline}}, {{ left }} left",
  dmMessageVariants: ["B: {{left}} left"],
  trackedLinks: [{ slug: "free" }],
  dmAttachments: [{ type: "file", url: "https://x/free.pdf" }],
  paidDmMessage: "  Paid now: https://pay.example.com code COMMENT20 ",
};

describe("free window", () => {
  it("leaves a campaign with no window untouched", () => {
    const c = { dmMessage: "hi {{left}}", trackedLinks: [{ slug: "a" }] };
    expect(applyFreeWindow(c, 999, now)).toBe(c);
  });

  it("open: fills claims left and the deadline, keeps the free link", () => {
    const c = { ...base, freeUntil: "2026-12-05T23:00:00Z", freeClaimsCap: 50 };
    const out = applyFreeWindow(c, 12, now);
    expect(out.dmMessage).toBe("Free guide until 5 December, 38 left");
    expect(out.dmMessageVariants).toEqual(["B: 38 left"]);
    expect(out.trackedLinks).toEqual([{ slug: "free" }]);
  });

  it("closed by date: the paid message alone, no free link or file", () => {
    const c = { ...base, freeUntil: "2026-12-01T09:59:59Z" };
    const out = applyFreeWindow(c, 0, now);
    expect(out).toMatchObject({
      dmMessage: "Paid now: https://pay.example.com code COMMENT20",
      dmMessageVariants: [],
      trackedLinks: [],
      dmAttachments: [],
    });
  });

  it("closed by count at the cap, open one below it", () => {
    const c = { ...base, freeClaimsCap: 100 };
    expect(isFreeWindowOpen(c, 99, now)).toBe(true);
    expect(applyFreeWindow(c, 99, now).dmMessage).toContain("1 left");
    expect(applyFreeWindow(c, 100, now).dmMessage).toBe("Paid now: https://pay.example.com code COMMENT20");
  });

  it("closed with no paid message still answers with the free DM", () => {
    const c = { ...base, paidDmMessage: " ", freeClaimsCap: 1 };
    expect(applyFreeWindow(c, 5, now).dmMessage).toBe("Free guide until , 0 left");
  });
});
