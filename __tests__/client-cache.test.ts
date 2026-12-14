import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { readCache, writeCache } from "../lib/client-cache";

let store: Map<string, string>;
let full = false;

beforeEach(() => {
  store = new Map();
  full = false;
  vi.useFakeTimers();
  vi.setSystemTime(1_000_000);
  vi.stubGlobal("window", {
    sessionStorage: {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => {
        if (full) throw new Error("QuotaExceeded");
        store.set(k, v);
      },
    },
  });
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe("client cache", () => {
  it("writes data with the time and reads it back fresh, then stale", () => {
    writeCache("k", { a: 1 });
    expect(store.get("k")).toBe('{"data":{"a":1},"ts":1000000}');
    expect(readCache("k", 100)).toEqual({ data: { a: 1 }, stale: false });
    vi.setSystemTime(1_000_100);
    expect(readCache("k", 100)).toEqual({ data: { a: 1 }, stale: false });
    vi.setSystemTime(1_000_101);
    expect(readCache("k", 100)).toEqual({ data: { a: 1 }, stale: true });
  });

  it("is empty and stale for missing, broken or null entries", () => {
    expect(readCache("none", 100)).toEqual({ data: null, stale: true });
    store.set("bad", "{oops");
    expect(readCache("bad", 100)).toEqual({ data: null, stale: true });
    store.set("nul", "null");
    expect(readCache("nul", 100)).toEqual({ data: null, stale: true });
  });

  it("ignores a full store", () => {
    full = true;
    expect(() => writeCache("k", 1)).not.toThrow();
    expect(store.size).toBe(0);
  });

  it("does nothing on the server", () => {
    vi.unstubAllGlobals();
    expect(readCache("k", 100)).toEqual({ data: null, stale: true });
    expect(() => writeCache("k", 1)).not.toThrow();
  });
});
