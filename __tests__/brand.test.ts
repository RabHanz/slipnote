import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { brand } from "@/lib/brand";

describe("brand tokens", () => {
  it("lib/brand.ts mirrors the CSS tokens, so a rebrand stays a token swap", () => {
    const css = readFileSync(join(__dirname, "../app/globals.css"), "utf8");
    const token = (name: string) => css.match(new RegExp(`--color-${name}:\\s*(#[0-9a-f]{6})`, "i"))?.[1].toLowerCase();
    expect(brand.paper).toBe(token("background"));
    expect(brand.ink).toBe(token("foreground"));
    expect(brand.accent).toBe(token("accent"));
  });
});
