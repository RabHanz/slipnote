import { describe, expect, it } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { CampaignRow, type CampaignRowProps } from "../components/campaign-list/campaign-row";
import {
  buildPostMediaLookup,
  campaignBadges,
  campaignHeadline,
  campaignStats,
  campaignsUrl,
  duplicateBody,
  filterCampaigns,
  listSummary,
  mediaAccountIds,
  POST_MEDIA_CACHE_MS,
  postMediaCacheKey,
  postsUrl,
  STATUS_FILTERS,
  type CampaignListItem,
} from "../lib/campaigns/list-view";

const link = (n: number, label: string | null = null) => ({
  id: `l${n}`,
  slug: `s${n}`,
  label,
  destinationUrl: `https://x.test/${n}`,
  trackedUrl: `https://sn.test/r/s${n}`,
  _count: { clicks: n },
});

const item = (patch: Partial<CampaignListItem> = {}): CampaignListItem => ({
  id: "c1",
  provenance: null,
  name: "Fridge sheet",
  goal: null,
  postId: "p1",
  postUrl: "https://ig.test/p/1",
  pendingNextReel: false,
  matchAnyPost: false,
  keywords: ["Fridge", "sheet"],
  matchAnyWord: false,
  dmMessage: "Here is the {link}",
  openingDmEnabled: true,
  openingDmMessage: "Tap below",
  openingDmButtonLabel: "Send it",
  publicReplyEnabled: true,
  publicReplyMessage: null,
  publicReplyMessages: ["Sent!"],
  requireFollow: false,
  followPromptMessage: null,
  followPromptButtonLabel: null,
  isActive: true,
  wholeWordMatch: true,
  instagramAccountId: "acct1",
  instagramAccount: { username: "brand", instagramId: "ig1" },
  reportShareSlug: null,
  reportShareEnabled: false,
  reportUrl: null,
  createdAt: "2026-01-01T00:00:00Z",
  _count: { dmLogs: 3 },
  trackedLinks: [],
  analytics: { runs: 12, sent: 10, skipped: 1, failed: 1, clicks: 4, ctr: 40, topKeywords: [] },
  ...patch,
});

describe("campaigns list", () => {
  it("asks for one account's campaigns or all of them", () => {
    expect(campaignsUrl("all")).toBe("/api/automations");
    expect(campaignsUrl("acct 1")).toBe("/api/automations?instagramAccountId=acct+1");
  });

  it("filters by status, then searches name, words and message without case", () => {
    const list = [
      item({ id: "a", name: "Guide", keywords: ["PDF"], dmMessage: "free", isActive: true }),
      item({ id: "b", name: "Recipe", keywords: ["soup"], dmMessage: "Link to the GUIDE", isActive: false }),
      item({ id: "c", name: "Other", keywords: ["x"], dmMessage: "y", isActive: false }),
    ];
    const ids = (s: Parameters<typeof filterCampaigns>[1], q: string) => filterCampaigns(list, s, q).map((c) => c.id);
    expect(ids("all", "")).toEqual(["a", "b", "c"]);
    expect(ids("active", "")).toEqual(["a"]);
    expect(ids("paused", "")).toEqual(["b", "c"]);
    expect(ids("all", "  guide ")).toEqual(["a", "b"]);
    expect(ids("all", "pdf")).toEqual(["a"]);
    expect(ids("paused", "guide")).toEqual(["b"]);
    expect(ids("all", "   ")).toEqual(["a", "b", "c"]);
    expect(STATUS_FILTERS).toEqual(["all", "active", "paused"]);
  });

  it("counts what is shown and what is listening", () => {
    expect(listSummary(3, 5, 2)).toBe("3 of 5 keywords, 2 listening");
    expect(listSummary(5, 5, 0)).toBe("5 keywords, 0 listening");
    expect(listSummary(1, 1, 1)).toBe("1 keyword, 1 listening");
    expect(listSummary(0, 1, 1)).toBe("0 of 1 keyword, 1 listening");
    expect(listSummary(0, 0, 0)).toBe("0 keywords, 0 listening");
  });

  it("heads each row with its words", () => {
    expect(campaignHeadline(item())).toBe("Fridge · sheet");
    expect(campaignHeadline(item({ matchAnyWord: true }))).toBe("Any comment");
  });

  it("labels each row", () => {
    expect(campaignBadges(item())).toEqual([{ label: "Active", tone: "live" }]);
    expect(
      campaignBadges(item({ isActive: false, pendingNextReel: true, requireFollow: true, trackedLinks: [link(1), link(2)] }))
    ).toEqual([
      { label: "Paused", tone: "paused" },
      { label: "Waiting for next reel", tone: "waiting" },
      { label: "Follow gate", tone: "feature" },
      { label: "2 links", tone: "feature" },
    ]);
    expect(campaignBadges(item({ trackedLinks: [link(1)] }))).toHaveLength(1);
  });

  it("lists the stats in order", () => {
    expect(campaignStats(item().analytics)).toEqual(["12 runs", "40% CTR", "10 sent", "1 skipped", "1 failed", "4 clicks"]);
  });

  it("duplicates as a paused copy that keeps its post only when tied to one", () => {
    const one = duplicateBody(item({ trackedLinks: [link(1), link(2, "Shop")] }));
    expect(one).toEqual({
      name: "Fridge sheet copy",
      instagramAccountId: "acct1",
      postId: "p1",
      postUrl: "https://ig.test/p/1",
      matchAnyPost: false,
      pendingNextReel: false,
      matchAnyWord: false,
      keywords: ["Fridge", "sheet"],
      dmMessage: "Here is the {link}",
      openingDmEnabled: true,
      openingDmMessage: "Tap below",
      openingDmButtonLabel: "Send it",
      publicReplyEnabled: true,
      publicReplyMessages: ["Sent!"],
      trackedDestinationUrl: "https://x.test/1",
      secondaryDestinationUrl: "https://x.test/2",
      secondaryButtonLabel: "Shop",
      requireFollow: false,
      followPromptMessage: null,
      followPromptButtonLabel: null,
      wholeWordMatch: true,
      isActive: false,
    });
    const any = duplicateBody(item({ matchAnyPost: true }));
    expect([any.postId, any.postUrl, any.matchAnyPost]).toEqual([null, null, true]);
    const next = duplicateBody(item({ pendingNextReel: true }));
    expect([next.postId, next.postUrl, next.pendingNextReel]).toEqual([null, null, true]);
    const bare = duplicateBody(item({ trackedLinks: [] }));
    expect([bare.trackedDestinationUrl, bare.secondaryDestinationUrl, bare.secondaryButtonLabel]).toEqual(["", "", "Open link"]);
    expect(duplicateBody(item({ trackedLinks: [link(1), link(2)] })).secondaryButtonLabel).toBe("Open link");
  });

  it("finds thumbnails and playable reels per post, cached per set of accounts", () => {
    expect(mediaAccountIds([{ instagramAccountId: "b" }, { instagramAccountId: "a" }, { instagramAccountId: "b" }])).toEqual(["a", "b"]);
    expect(postMediaCacheKey(["a", "b"])).toBe("ig-media:a,b");
    expect(postsUrl("a")).toBe("/api/instagram/posts?instagramAccountId=a&limit=50");
    expect(POST_MEDIA_CACHE_MS).toBe(900_000);
    expect(
      buildPostMediaLookup([
        [
          { id: "img", media_type: "IMAGE", media_url: "https://cdn/img.jpg" },
          { id: "reel", media_type: "VIDEO", media_url: "https://cdn/reel.mp4", thumbnail_url: "https://cdn/reel.jpg" },
          { id: "bare", media_type: "VIDEO" },
        ],
        [{ id: "carousel", media_type: "CAROUSEL_ALBUM", thumbnail_url: "https://cdn/c.jpg" }],
        [],
      ])
    ).toEqual({
      thumbs: { img: "https://cdn/img.jpg", reel: "https://cdn/reel.jpg", carousel: "https://cdn/c.jpg" },
      videos: { reel: "https://cdn/reel.mp4" },
    });
  });
});

describe("campaign row", () => {
  const noop = () => {};
  const render = (patch: Partial<CampaignListItem>, extra: Partial<CampaignRowProps> = {}) =>
    renderToStaticMarkup(
      createElement(CampaignRow, {
        campaign: item(patch),
        copied: false,
        onOpen: noop,
        onPlay: noop,
        onToggle: noop,
        onCopyPostUrl: noop,
        onDuplicate: noop,
        onDelete: noop,
        ...extra,
      })
    );

  it("shows the words, labels, message, link and numbers", () => {
    const html = render({
      provenance: { label: "Added by an agent" },
      requireFollow: true,
      trackedLinks: [link(1), link(2)],
      analytics: { runs: 12, sent: 10, skipped: 1, failed: 2, clicks: 4, ctr: 40, topKeywords: [{ keyword: "fridge", count: 7 }] },
    });
    const text = html.replace(/<[^>]+>/g, "|").replace(/\|+/g, "|");
    expect(text).toContain("|Fridge · sheet|Added by an agent|Fridge sheet|@brand|Active|Follow gate|2 links|");
    expect(text).toContain("|“Here is the {link}”|https://sn.test/r/s1|");
    expect(text).toContain("|12 runs|·|40% CTR|·|10 sent|·|1 skipped|·|2 failed|·|4 clicks|fridge: 7|");
    expect(html).toContain('<span class="font-medium text-foreground">12 runs</span>');
    expect(html).toContain("<span>10 sent</span>");
    expect(text).toContain("|Copy URL|");
    expect(html).toContain("bg-accent");
    expect(html).toContain("left-6");
  });

  it("shows a paused row without a post URL, thumbnail or menu open", () => {
    const html = render({ isActive: false, postUrl: null });
    expect(html).toContain(">Paused<");
    expect(html).toContain("bg-zinc-300");
    expect(html).not.toContain("Copy URL");
    expect(html).not.toContain("<img");
    expect(html).not.toContain("Duplicate");
  });

  it("plays a reel in place, opens other posts on Instagram, and says when copied", () => {
    const reel = render({}, { thumbnail: "https://cdn/t.jpg", videoUrl: "https://cdn/v.mp4", copied: true });
    expect(reel).toContain('aria-label="Play reel preview"');
    expect(reel).toContain('alt="Campaign reel"');
    expect(reel).toContain("Copied!");
    const post = render({}, { thumbnail: "https://cdn/t.jpg" });
    expect(post).toContain('href="https://ig.test/p/1"');
    expect(post).toContain('alt="Campaign post"');
  });
});
