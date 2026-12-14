import { describe, it, expect, vi } from "vitest";

vi.mock("@/lib/db/client", () => ({ prisma: {} }));
import {
  abVariantRows,
  abVerdict,
  variantClicks,
  campaignMetrics,
  detailPreviewContent,
  followUpTimingText,
  hasMainLink,
  hasSecondLink,
  matchSummary,
  sentLinks,
  thumbPlaceholder,
  triggerLabel,
  type CampaignWithStats,
} from "../lib/campaigns/detail";
import { savedPublicReplies } from "../lib/campaigns/types";
import { MIN_PEOPLE } from "../lib/spine/ab";

const campaign = (patch: Partial<CampaignWithStats> = {}): CampaignWithStats => ({
  id: "c1",
  name: "Fridge",
  postId: "p1",
  postUrl: null,
  pendingNextReel: false,
  matchAnyPost: false,
  keywords: ["fridge", "sheet"],
  matchAnyWord: false,
  dmTriggerEnabled: false,
  dmMessage: "here {link}",
  openingDmEnabled: false,
  openingDmMessage: null,
  openingDmButtonLabel: null,
  linkButtonLabel: null,
  requireFollow: false,
  followPromptMessage: null,
  followPromptButtonLabel: null,
  followUpEnabled: false,
  followUpMessage: null,
  followUpDelayMinutes: null,
  publicReplyEnabled: false,
  publicReplyMessage: null,
  publicReplyMessages: [],
  isActive: true,
  instagramAccountId: "acct1",
  instagramAccount: { username: "brand" },
  trackedLinks: [],
  analytics: { sent: 10, skipped: 1, failed: 2, clicks: 4, ctr: 40 },
  ...patch,
});

describe("campaign detail summary", () => {
  it("labels the trigger", () => {
    expect(triggerLabel(campaign())).toBe("A specific post or reel");
    expect(triggerLabel(campaign({ pendingNextReel: true }))).toBe("Your next reel");
    expect(triggerLabel(campaign({ matchAnyPost: true, pendingNextReel: true }))).toBe("Any post or reel");
    expect(thumbPlaceholder(campaign())).toBe("Post");
    expect(thumbPlaceholder(campaign({ pendingNextReel: true }))).toBe("Any");
    expect(thumbPlaceholder(campaign({ matchAnyPost: true }))).toBe("Any");
  });

  it("summarises the words", () => {
    expect(matchSummary(campaign())).toBe("fridge, sheet");
    expect(matchSummary(campaign({ keywords: [] }))).toBe("No keywords");
    expect(matchSummary(campaign({ matchAnyWord: true }))).toBe("Any comment");
  });

  it("reads the public replies, list first, then the legacy one", () => {
    expect(savedPublicReplies(campaign({ publicReplyMessages: ["a", "b"], publicReplyMessage: "old" }))).toEqual(["a", "b"]);
    expect(savedPublicReplies(campaign({ publicReplyMessage: "old" }))).toEqual(["old"]);
    expect(savedPublicReplies(campaign())).toEqual([]);
  });

  it("finds the links that were sent", () => {
    const links = [
      { destinationUrl: "https://a.example", trackedUrl: "https://t/1" },
      { destinationUrl: "", label: "x" },
    ];
    const c = campaign({ trackedLinks: links });
    expect(hasMainLink(c)).toBe(true);
    expect(hasSecondLink(c)).toBe(false);
    expect(sentLinks(c)).toEqual([links[0]]);
    expect(hasMainLink(campaign({ trackedLinks: undefined }))).toBe(false);
    expect(sentLinks(campaign({ trackedLinks: undefined }))).toEqual([]);
  });

  it("phrases the follow-up timing", () => {
    expect(followUpTimingText(campaign({ followUpDelayMinutes: 15 }))).toBe("Sent 15 min after the link.");
    expect(followUpTimingText(campaign({ followUpDelayMinutes: 0 }))).toBe("Sent right after the link.");
    expect(followUpTimingText(campaign())).toBe("Sent right after the link.");
  });
});

describe("campaign detail insights", () => {
  it("lists the headline numbers", () => {
    expect(campaignMetrics(campaign().analytics)).toEqual([
      { label: "Sends", value: 10 },
      { label: "Clicks", value: 4 },
      { label: "CTR", value: "40%" },
      { label: "Failed", value: 2 },
    ]);
  });

  it("shows the A/B rows only with two or more versions", () => {
    const base = campaign().analytics;
    expect(abVariantRows(base)).toBeNull();
    expect(abVariantRows({ ...base, variants: [{ variant: 0, sent: 3 }] })).toBeNull();
    expect(
      abVariantRows({
        ...base,
        variants: [
          { variant: 0, sent: 3 },
          { variant: 1, sent: 5 },
          { variant: 2, sent: 1 },
        ],
      })
    ).toEqual([
      { variant: 0, sent: 3, label: "Main" },
      { variant: 1, sent: 5, label: "Version 2" },
      { variant: 2, sent: 1, label: "Version 3" },
    ]);
  });
});

describe("detailPreviewContent", () => {
  it("previews a full campaign with its tracked link", () => {
    expect(
      detailPreviewContent(
        campaign({
          dmTriggerEnabled: true,
          publicReplyEnabled: true,
          publicReplyMessages: ["sent!", "b"],
          openingDmEnabled: true,
          openingDmMessage: "hi",
          openingDmButtonLabel: "Go",
          linkButtonLabel: "Get it",
          trackedLinks: [
            { destinationUrl: "https://a.example", trackedUrl: "https://t/1" },
            { destinationUrl: "https://b.example", label: "Second" },
          ],
          requireFollow: true,
          followPromptMessage: "follow",
          followPromptButtonLabel: "done",
          followUpEnabled: true,
          followUpMessage: "thanks",
          followUpDelayMinutes: 20,
        })
      )
    ).toEqual({
      sampleComment: "fridge",
      dmTriggerEnabled: true,
      publicReplyEnabled: true,
      publicReplyMessage: "sent!",
      openingDmEnabled: true,
      openingDmMessage: "hi",
      openingDmButtonLabel: "Go",
      revealMessage: "here {link}",
      hasLink: true,
      linkButtonLabel: "Get it",
      linkUrl: "https://t/1",
      hasSecondLink: true,
      secondLinkButtonLabel: "Second",
      requireFollow: true,
      followPromptMessage: "follow",
      followPromptButtonLabel: "done",
      followUpEnabled: true,
      followUpMessage: "thanks",
      followUpDelayMinutes: 20,
    });
  });

  it("fills sample text and defaults for a sparse campaign", () => {
    const sparse = { ...campaign({ keywords: [], trackedLinks: undefined }), followUpEnabled: undefined } as unknown as CampaignWithStats;
    expect(detailPreviewContent(sparse)).toMatchObject({
      sampleComment: "LINK",
      publicReplyMessage: "",
      openingDmMessage: "",
      openingDmButtonLabel: "",
      hasLink: false,
      linkButtonLabel: "Open link",
      linkUrl: undefined,
      hasSecondLink: false,
      secondLinkButtonLabel: "Open link",
      followPromptMessage: "",
      followPromptButtonLabel: "i'm following",
      followUpEnabled: false,
      followUpMessage: "",
      followUpDelayMinutes: 0,
    });
    expect(detailPreviewContent(campaign({ matchAnyWord: true })).sampleComment).toBe("nice!");
  });

  it("uses the destination when there is no tracked URL, and keeps an empty label", () => {
    const p = detailPreviewContent(
      campaign({ linkButtonLabel: "", trackedLinks: [{ destinationUrl: "https://a.example" }, { destinationUrl: "https://b.example", label: "" }] })
    );
    expect(p).toMatchObject({ linkUrl: "https://a.example", linkButtonLabel: "", secondLinkButtonLabel: "" });
  });
});

describe("A/B verdict", () => {
  const analytics = { sent: 0, skipped: 0, failed: 0, clicks: 0, ctr: 0 };

  it("shows the click share only once a version reached people", () => {
    expect(variantClicks({ variant: 0, sent: 3 })).toBeNull();
    expect(variantClicks({ variant: 0, sent: 3, people: 0, clicked: 0 })).toBeNull();
    expect(variantClicks({ variant: 1, sent: 210, people: 200, clicked: 81 })).toEqual({ share: "41%", people: 200 });
  });

  it("names the winner with both rates, or says why there is none", () => {
    expect(abVerdict({ ...analytics, abWinner: { variant: 1, rate: 0.4, runnerUpRate: 0.2, lift: 1 } })).toBe(
      "Version 2 wins: 40% clicked against 20%, a gap too big to be luck. Keep it and drop the others."
    );
    expect(abVerdict({ ...analytics, abWinner: { variant: 0, rate: 0.5, runnerUpRate: 0.25, lift: 1 } })).toMatch(/^Main wins/);
    expect(abVerdict({ ...analytics, abWinner: null })).toBe(
      `No winner yet: each version needs at least ${MIN_PEOPLE} people and a gap bigger than chance.`
    );
  });
});
