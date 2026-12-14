import { spawnSync } from "node:child_process";
import path from "node:path";
import { describe, expect, it } from "vitest";

const root = path.resolve(__dirname, "..");

/** Run the script the way its usage line says, and keep what a person would see. */
function dryRun(...keywords: string[]) {
  const run = spawnSync(path.join(root, "node_modules/.bin/tsx"), ["scripts/keyword-dry-run.ts", ...keywords], {
    cwd: root,
    encoding: "utf8",
  });
  return { code: run.status, out: run.stdout, err: run.stderr };
}

describe("scripts/keyword-dry-run.ts", () => {
  it("prints how each typed variant matches, and passes when the expected ones hold", () => {
    const run = dryRun("START", "GO", "Build");
    expect(run.code).toBe(0);
    expect(run.err).toBe("");
    expect(run.out).toMatchSnapshot();
  }, 20_000);

  it("fails when a comment that should not match does", () => {
    const run = dryRun("post");
    expect(run.code).toBe(1);
    expect(run.out).toMatchSnapshot();
  }, 20_000);

  it("explains itself when given no keyword", () => {
    expect(dryRun()).toEqual({ code: 2, out: "", err: "usage: keyword-dry-run.ts KEYWORD [KEYWORD...]\n" });
  }, 20_000);
});
