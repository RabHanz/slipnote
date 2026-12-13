import { afterEach, describe, expect, it, vi } from "vitest";

const { findUnique } = vi.hoisted(() => ({ findUnique: vi.fn() }));
vi.mock("@/lib/db/client", () => ({ prisma: { workspace: { findUnique } } }));

import { planAllows, withCampaignEntitlements, workspaceHas } from "../lib/entitlements";

const campaign = {
  workspaceId: "w1",
  smartRepliesEnabled: true,
  smartPublicReplyEnabled: true,
  dmMessageVariants: ["b", "c"],
};

afterEach(() => {
  vi.unstubAllEnvs();
  findUnique.mockReset();
});

describe("entitlements", () => {
  it("self-hosted: everything is on, and the database is never asked", async () => {
    expect(planAllows("free", "smart_replies", false)).toBe(true);
    expect(await workspaceHas("w1", "team_seats")).toBe(true);
    expect(await withCampaignEntitlements(campaign)).toBe(campaign);
    expect(findUnique).not.toHaveBeenCalled();
  });

  it("hosted: the plan decides, unknown plans get nothing", () => {
    expect(planAllows("free", "ab_dms", true)).toBe(false);
    expect(planAllows("pro", "ab_dms", true)).toBe(true);
    expect(planAllows("nonsense", "integrations", true)).toBe(false);
    expect(planAllows(null, "integrations", true)).toBe(false);
  });

  it("hosted free plan: smart replies and A/B versions are switched off for the run", async () => {
    vi.stubEnv("SLIPNOTE_HOSTED", "1");
    findUnique.mockResolvedValue({ plan: "free" });
    const run = await withCampaignEntitlements(campaign);
    expect(run).toMatchObject({ smartRepliesEnabled: false, smartPublicReplyEnabled: false, dmMessageVariants: [] });
    expect(campaign.smartRepliesEnabled).toBe(true); // stored campaign untouched
  });

  it("hosted pro plan: the campaign runs as saved", async () => {
    vi.stubEnv("SLIPNOTE_HOSTED", "1");
    findUnique.mockResolvedValue({ plan: "pro" });
    expect(await withCampaignEntitlements(campaign)).toEqual(campaign);
  });
});
