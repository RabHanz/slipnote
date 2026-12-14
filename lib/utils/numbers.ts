/** 1.3M, 45.6K, 999 (and -1.5K): the short form for stat tiles and chart axes. */
export function compactNumber(n: number): string {
  const size = Math.abs(n);
  if (size >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`;
  if (size >= 1_000) return `${(n / 1_000).toFixed(1)}K`;
  return n.toLocaleString();
}

/** +355, -10, 0: a change, with its sign always shown when it is positive. */
export function signedNumber(n: number): string {
  return `${n > 0 ? "+" : ""}${n.toLocaleString()}`;
}
