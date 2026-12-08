import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/db/client", () => ({ prisma: {} }));
vi.mock("@/lib/auth", () => ({ getCurrentUserId: async () => null, getCurrentWorkspaceId: async () => null }));

import { withReadmeBlock } from "@/lib/readme-block";

describe("README", () => {
  const readme = readFileSync(new URL("../README.md", import.meta.url), "utf8");

  it("lists exactly what the code can do (run `npm run readme` after adding or renaming a capability or event)", () => {
    expect(withReadmeBlock(readme)).toBe(readme);
  });

  it("keeps the credit to the projects it was forked from", () => {
    expect(readme).toContain("diwenne/openreply");
    expect(readme).toContain("LICENSE-MIT");
  });
});
