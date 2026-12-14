/**
 * A/B of the DM: a winner is called on people who clicked, and only when the
 * gap would be unlikely by chance with enough people on each side.
 */

import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/db/client", () => ({ prisma: {} }));

import { MIN_PEOPLE, callWinner } from "../lib/spine/ab";

describe("callWinner", () => {
  it("calls a clear winner", () => {
    const w = callWinner([
      { variant: 0, people: 200, clicked: 40 },
      { variant: 1, people: 200, clicked: 80 },
    ]);
    expect(w?.variant).toBe(1);
    expect(w?.rate).toBeCloseTo(0.4);
    expect(w?.runnerUpRate).toBeCloseTo(0.2);
    expect(w?.lift).toBeCloseTo(1);
  });

  it("calls nothing on a gap that could be luck", () => {
    expect(
      callWinner([
        { variant: 0, people: 100, clicked: 20 },
        { variant: 1, people: 100, clicked: 24 },
      ])
    ).toBeNull();
  });

  it("calls nothing until each version reached enough people", () => {
    expect(
      callWinner([
        { variant: 0, people: MIN_PEOPLE - 1, clicked: 0 },
        { variant: 1, people: 500, clicked: 400 },
      ])
    ).toBeNull();
  });

  it("needs two versions with people", () => {
    expect(callWinner([{ variant: 0, people: 500, clicked: 100 }])).toBeNull();
    expect(callWinner([])).toBeNull();
  });

  it("compares the best with the runner-up, not the worst", () => {
    const w = callWinner([
      { variant: 0, people: 300, clicked: 30 },
      { variant: 1, people: 300, clicked: 100 },
      { variant: 2, people: 300, clicked: 95 },
    ]);
    expect(w).toBeNull();
  });
});
