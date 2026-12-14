/**
 * Rewind: a campaign armed on a post that already has comments answers those
 * too, back to Meta's 7-day private-reply limit, then falls back to the normal
 * look-back once the backlog is drained.
 */

import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/db/client", () => ({ prisma: {} }));

import { REWIND_HOURS, lookbackSince, rewindDone } from "../lib/polling/comment-reconciler";

const HOUR = 60 * 60 * 1000;
const NOW = Date.UTC(2026, 11, 9, 4, 0, 0);

describe("rewind", () => {
  it("reaches back further than the normal sweep, but inside Meta's 7 days", () => {
    const normal = NOW - lookbackSince(NOW, false);
    const rewind = NOW - lookbackSince(NOW, true);
    expect(rewind).toBeGreaterThan(normal);
    expect(rewind).toBe(REWIND_HOURS * HOUR);
    expect(rewind).toBeLessThan(7 * 24 * HOUR);
  });

  it("is done only after a clean sweep that left nothing behind the cap", () => {
    expect(rewindDone({ enqueued: 3, errors: [] })).toBe(true);
    expect(rewindDone({ enqueued: 0, errors: [] })).toBe(true);
    expect(rewindDone({ enqueued: 30, errors: [] })).toBe(false); // hit the cap: more may be waiting
    expect(rewindDone({ enqueued: 1, errors: ["Meta 368: rate limited"] })).toBe(false);
  });
});
