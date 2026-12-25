import { describe, it, expect } from "vitest";
import {
  EMPTY_FORM,
  buildCampaignPayload,
  clampFollowUpDelay,
  clampHour,
  defaultSendHours,
  formFromCampaign,
  formFromImportRow,
  parseKeywords,
  saveErrorMessage,
  validateCampaignForm,
  withLinkToken,
  type CampaignForm,
} from "../lib/campaigns/form";
import { builderPreviewContent, campaignSentence, followUpTimingHint, quoteSnippet } from "../lib/campaigns/display";
import type { SavedCampaign } from "../lib/campaigns/types";
import type { CampaignExtras } from "../components/campaign-extras";

const noExtraTriggers = { liveCommentsEnabled: false, refKey: "", adTriggerEnabled: false };
const extras = { utmCampaign: "spring", quickReplies: [] } as unknown as CampaignExtras;

const form = (patch: Partial<CampaignForm> = {}): CampaignForm => ({
  ...EMPTY_FORM,
  instagramAccountId: "acct1",
  postId: "p1",
  postUrl: "https://instagram.com/p/1",
  keywordText: "fridge, sheet",
  dmMessage: "here you go {link}",
  ...patch,
});

const saved = (patch: Partial<SavedCampaign> = {}): SavedCampaign => ({
  id: "c1",
  name: "Fridge",
  postId: "p1",
  postUrl: "https://instagram.com/p/1",
  pendingNextReel: false,
  matchAnyPost: false,
  keywords: ["fridge", "sheet"],
  matchAnyWord: false,
  dmTriggerEnabled: true,
  dmMessage: "here {link}",
  openingDmEnabled: true,
  openingDmMessage: "hi",
  openingDmButtonLabel: "Send",
  linkButtonLabel: "Get it",
  requireFollow: true,
  followPromptMessage: "follow pls",
  followPromptButtonLabel: "done",
  followUpEnabled: true,
  followUpMessage: "thanks",
  followUpDelayMinutes: 30,
  sendHoursStart: 20,
  sendHoursEnd: 2,
  sendHoursTz: null,
  publicReplyEnabled: true,
  rewindPending: true,
  publicReplyMessage: null,
  publicReplyMessages: ["sent!", "check DMs"],
  isActive: false,
  instagramAccountId: "acct9",
  trackedLinks: [
    { destinationUrl: "https://a.example", label: null },
    { destinationUrl: "https://b.example", label: "Second" },
  ],
  ...patch,
});

describe("parseKeywords / withLinkToken / clampFollowUpDelay", () => {
  it("splits on commas, trims and drops blanks", () => {
    expect(parseKeywords(" a, b ,,c , ")).toEqual(["a", "b", "c"]);
    expect(parseKeywords("")).toEqual([]);
  });

  it("appends {link} once", () => {
    expect(withLinkToken("hello ")).toBe("hello {link}");
    expect(withLinkToken("")).toBe("{link}");
    expect(withLinkToken("  ")).toBe("{link}");
    expect(withLinkToken(" go {link} now ")).toBe(" go {link} now ");
  });

  it("clamps the delay to whole minutes within a day", () => {
    expect(clampFollowUpDelay("15")).toBe(15);
    expect(clampFollowUpDelay("15.9")).toBe(15);
    expect(clampFollowUpDelay("-5")).toBe(0);
    expect(clampFollowUpDelay("5000")).toBe(1440);
    expect(clampFollowUpDelay("")).toBe(0);
    expect(clampFollowUpDelay("abc")).toBe(0);
  });
});

describe("validateCampaignForm", () => {
  it("passes a complete form", () => {
    expect(validateCampaignForm(form(), noExtraTriggers)).toBeNull();
  });

  it("needs an account before anything else", () => {
    expect(validateCampaignForm(form({ instagramAccountId: "", postId: null, dmMessage: "" }), noExtraTriggers)).toBe(
      "Choose the Instagram account this keyword is for. If none is listed, connect one in Settings."
    );
  });

  it("needs a post for a specific-post trigger unless another trigger is on", () => {
    const noPost = form({ postId: null });
    expect(validateCampaignForm(noPost, noExtraTriggers)).toBe("Pick a post or reel to trigger the campaign.");
    expect(validateCampaignForm(noPost, { ...noExtraTriggers, liveCommentsEnabled: true })).toBeNull();
    expect(validateCampaignForm(noPost, { ...noExtraTriggers, refKey: " promo " })).toBeNull();
    expect(validateCampaignForm(noPost, { ...noExtraTriggers, refKey: "   " })).toBe(
      "Pick a post or reel to trigger the campaign."
    );
    expect(validateCampaignForm(noPost, { ...noExtraTriggers, adTriggerEnabled: true })).toBeNull();
    expect(validateCampaignForm(form({ postId: null, triggerScope: "any" }), noExtraTriggers)).toBeNull();
    expect(validateCampaignForm(form({ postId: null, triggerScope: "next" }), noExtraTriggers)).toBeNull();
  });

  it("needs a keyword unless any word matches", () => {
    expect(validateCampaignForm(form({ keywordText: " , " }), noExtraTriggers)).toBe(
      "Add at least one keyword, or switch to any word."
    );
    expect(validateCampaignForm(form({ keywordText: "", matchMode: "any" }), noExtraTriggers)).toBeNull();
  });

  it("needs the DM text", () => {
    expect(validateCampaignForm(form({ dmMessage: "  " }), noExtraTriggers)).toBe("Add the DM with the link.");
  });

  it("needs both opening DM fields when it is on", () => {
    const msg = "Your opening DM needs a message and a button label.";
    expect(validateCampaignForm(form({ openingDmEnabled: true, openingDmButtonLabel: "Go" }), noExtraTriggers)).toBe(msg);
    expect(validateCampaignForm(form({ openingDmEnabled: true, openingDmMessage: "Hi" }), noExtraTriggers)).toBe(msg);
    expect(
      validateCampaignForm(form({ openingDmEnabled: true, openingDmMessage: "Hi", openingDmButtonLabel: " " }), noExtraTriggers)
    ).toBe(msg);
    expect(
      validateCampaignForm(form({ openingDmEnabled: true, openingDmMessage: "Hi", openingDmButtonLabel: "Go" }), noExtraTriggers)
    ).toBeNull();
    expect(validateCampaignForm(form({ openingDmMessage: "" }), noExtraTriggers)).toBeNull();
  });
});

describe("buildCampaignPayload", () => {
  it("sends every field, in order, with the extras last", () => {
    const payload = buildCampaignPayload(
      form({
        name: "  Fridge  ",
        dmTriggerEnabled: true,
        trackedDestinationUrl: " https://x.example ",
        linkButtonLabel: " Grab ",
        secondaryDestinationUrl: " ",
        secondaryButtonLabel: "  ",
      }),
      { username: "brand", isActive: true, extras }
    );
    expect(Object.keys(payload)).toEqual([
      "name",
      "instagramAccountId",
      "postId",
      "postUrl",
      "matchAnyPost",
      "pendingNextReel",
      "matchAnyWord",
      "keywords",
      "dmTriggerEnabled",
      "dmMessage",
      "openingDmEnabled",
      "openingDmMessage",
      "openingDmButtonLabel",
      "publicReplyEnabled",
      "rewindPending",
      "publicReplyMessages",
      "trackedDestinationUrl",
      "linkButtonLabel",
      "secondaryDestinationUrl",
      "secondaryButtonLabel",
      "requireFollow",
      "followPromptMessage",
      "followPromptButtonLabel",
      "followUpEnabled",
      "followUpMessage",
      "followUpDelayMinutes",
      "sendHoursStart",
      "sendHoursEnd",
      "sendHoursTz",
      "isActive",
      "utmCampaign",
      "quickReplies",
    ]);
    expect(payload).toEqual({
      name: "Fridge",
      instagramAccountId: "acct1",
      postId: "p1",
      postUrl: "https://instagram.com/p/1",
      matchAnyPost: false,
      pendingNextReel: false,
      matchAnyWord: false,
      keywords: ["fridge", "sheet"],
      dmTriggerEnabled: true,
      dmMessage: "here you go {link}",
      openingDmEnabled: false,
      openingDmMessage: null,
      openingDmButtonLabel: null,
      publicReplyEnabled: false,
      rewindPending: false,
      publicReplyMessages: [],
      trackedDestinationUrl: "https://x.example",
      linkButtonLabel: "Grab",
      secondaryDestinationUrl: "",
      secondaryButtonLabel: "Open link",
      requireFollow: false,
      followPromptMessage: "",
      followPromptButtonLabel: "",
      followUpEnabled: false,
      followUpMessage: "",
      followUpDelayMinutes: 0,
      sendHoursStart: null,
      sendHoursEnd: null,
      sendHoursTz: null,
      isActive: true,
      utmCampaign: "spring",
      quickReplies: [],
    });
  });

  it("names an unnamed campaign after the account and saves the given status", () => {
    const p = buildCampaignPayload(form({ name: "  ", isActive: true }), { username: "brand", isActive: false, extras });
    expect(p.name).toBe("Campaign for @brand");
    expect(p.isActive).toBe(false);
  });

  it("drops the post for any-post and next-post triggers", () => {
    const any = buildCampaignPayload(form({ triggerScope: "any" }), { username: "b", isActive: true, extras });
    expect([any.postId, any.postUrl, any.matchAnyPost, any.pendingNextReel]).toEqual([null, null, true, false]);
    const next = buildCampaignPayload(form({ triggerScope: "next" }), { username: "b", isActive: true, extras });
    expect([next.postId, next.postUrl, next.matchAnyPost, next.pendingNextReel]).toEqual([null, null, false, true]);
  });

  it("sends no keywords when any word matches", () => {
    const p = buildCampaignPayload(form({ matchMode: "any" }), { username: "b", isActive: true, extras });
    expect(p.matchAnyWord).toBe(true);
    expect(p.keywords).toEqual([]);
  });

  it("keeps the enabled optional steps, trimmed (the opening DM raw)", () => {
    const p = buildCampaignPayload(
      form({
        openingDmEnabled: true,
        openingDmMessage: " Hi ",
        openingDmButtonLabel: " Go ",
        publicReplyEnabled: true,
        publicReplyMessages: [" a ", "", "  ", "b"],
        requireFollow: true,
        followPromptMessage: " follow ",
        followPromptButtonLabel: "  ",
        followUpEnabled: true,
        followUpMessage: " thanks ",
        followUpDelayMinutes: 45,
      }),
      { username: "b", isActive: true, extras }
    );
    expect(p).toMatchObject({
      openingDmMessage: " Hi ",
      openingDmButtonLabel: " Go ",
      publicReplyMessages: ["a", "b"],
      followPromptMessage: "follow",
      followPromptButtonLabel: "i'm following",
      followUpMessage: "thanks",
      followUpDelayMinutes: 45,
    });
  });

  it("blanks the disabled steps even when they hold text", () => {
    const p = buildCampaignPayload(
      form({
        openingDmMessage: "Hi",
        publicReplyMessages: ["a"],
        followPromptMessage: "follow",
        followPromptButtonLabel: "ok",
        followUpMessage: "thanks",
        followUpDelayMinutes: 45,
      }),
      { username: "b", isActive: true, extras }
    );
    expect(p).toMatchObject({
      openingDmMessage: null,
      openingDmButtonLabel: null,
      publicReplyMessages: [],
      followPromptMessage: "",
      followPromptButtonLabel: "",
      followUpMessage: "",
      followUpDelayMinutes: 0,
    });
  });
});

describe("saveErrorMessage", () => {
  it("names the first failing field", () => {
    expect(saveErrorMessage({ error: "Invalid input", details: { fieldErrors: { keywords: ["Too long", "x"], name: ["y"] } } })).toBe(
      "keywords: Too long"
    );
  });
  it("falls back to the error, then a generic message", () => {
    expect(saveErrorMessage({ error: "Limit reached", details: { fieldErrors: {} } })).toBe("Limit reached");
    expect(saveErrorMessage({})).toBe("Failed to save campaign");
  });
});

describe("formFromCampaign", () => {
  it("loads every saved field and keeps the preview-only post details", () => {
    const current = { ...EMPTY_FORM, postThumb: "thumb.jpg", postCaption: "caption" };
    expect(formFromCampaign(saved(), current)).toEqual({
      name: "Fridge",
      instagramAccountId: "acct9",
      isActive: false,
      triggerScope: "specific",
      postId: "p1",
      postUrl: "https://instagram.com/p/1",
      postThumb: "thumb.jpg",
      postCaption: "caption",
      matchMode: "specific",
      keywordText: "fridge, sheet",
      dmTriggerEnabled: true,
      rewind: true,
      publicReplyEnabled: true,
      publicReplyMessages: ["sent!", "check DMs"],
      openingDmEnabled: true,
      openingDmMessage: "hi",
      openingDmButtonLabel: "Send",
      dmMessage: "here {link}",
      linkOpen: true,
      trackedDestinationUrl: "https://a.example",
      linkButtonLabel: "Get it",
      secondLinkOpen: true,
      secondaryDestinationUrl: "https://b.example",
      secondaryButtonLabel: "Second",
      requireFollow: true,
      followPromptMessage: "follow pls",
      followPromptButtonLabel: "done",
      followUpEnabled: true,
      followUpMessage: "thanks",
      followUpDelayMinutes: 30,
      sendHours: { start: 20, end: 2, tz: "UTC" },
    });
  });

  it("maps the trigger flags, any-post winning over next-post", () => {
    expect(formFromCampaign(saved({ matchAnyPost: true, pendingNextReel: true }), EMPTY_FORM).triggerScope).toBe("any");
    expect(formFromCampaign(saved({ pendingNextReel: true }), EMPTY_FORM).triggerScope).toBe("next");
    expect(formFromCampaign(saved({ matchAnyWord: true }), EMPTY_FORM).matchMode).toBe("any");
  });

  it("fills defaults for missing values", () => {
    const sparse = {
      ...saved({
        openingDmMessage: null,
        openingDmButtonLabel: null,
        linkButtonLabel: null,
        followPromptMessage: null,
        followPromptButtonLabel: null,
        followUpMessage: null,
        followUpDelayMinutes: null,
        publicReplyMessages: [],
        publicReplyMessage: null,
        trackedLinks: undefined,
      }),
      dmTriggerEnabled: undefined,
      requireFollow: undefined,
      followUpEnabled: undefined,
      sendHoursStart: undefined,
      sendHoursEnd: undefined,
      sendHoursTz: undefined,
    } as unknown as SavedCampaign;
    expect(formFromCampaign(sparse, EMPTY_FORM)).toMatchObject({
      dmTriggerEnabled: false,
      publicReplyMessages: [""],
      openingDmMessage: "",
      openingDmButtonLabel: "",
      linkOpen: false,
      trackedDestinationUrl: "",
      linkButtonLabel: "Open link",
      secondLinkOpen: false,
      secondaryDestinationUrl: "",
      secondaryButtonLabel: "Open link",
      requireFollow: false,
      followPromptMessage: "",
      followPromptButtonLabel: "i'm following",
      followUpEnabled: false,
      followUpMessage: "",
      followUpDelayMinutes: 0,
      sendHours: null,
    });
  });

  it("falls back to the legacy single public reply", () => {
    const c = saved({ publicReplyMessages: [], publicReplyMessage: "old reply" });
    expect(formFromCampaign(c, EMPTY_FORM).publicReplyMessages).toEqual(["old reply"]);
  });

  it("keeps a second link slot without a URL closed", () => {
    const c = saved({ trackedLinks: [{ destinationUrl: "https://a.example" }, { destinationUrl: "", label: null }] });
    expect(formFromCampaign(c, EMPTY_FORM)).toMatchObject({
      secondLinkOpen: false,
      secondaryDestinationUrl: "",
      secondaryButtonLabel: "Open link",
    });
  });
});

describe("formFromImportRow", () => {
  const current: CampaignForm = {
    ...form(),
    triggerScope: "any",
    matchMode: "any",
    postThumb: "t.jpg",
    postCaption: "cap",
    requireFollow: true,
    followUpEnabled: true,
    secondLinkOpen: true,
    isActive: false,
    dmTriggerEnabled: true,
    linkButtonLabel: "Grab",
  };

  it("fills the row's fields, clears the post and leaves the rest alone", () => {
    const next = formFromImportRow(
      {
        name: "Row",
        keywords: ["A", "B"],
        dmMessage: "dm",
        publicReply: "reply",
        trackedUrl: "https://t.example",
        openingDmMessage: "open",
        openingDmButtonLabel: "",
      },
      current
    );
    expect(next).toEqual({
      ...current,
      name: "Row",
      triggerScope: "specific",
      postId: null,
      postUrl: null,
      postThumb: null,
      postCaption: "",
      matchMode: "specific",
      keywordText: "A, B",
      dmMessage: "dm",
      publicReplyEnabled: true,
      publicReplyMessages: ["reply"],
      openingDmEnabled: true,
      openingDmMessage: "open",
      openingDmButtonLabel: "Send link",
      trackedDestinationUrl: "https://t.example",
      linkOpen: true,
    });
  });

  it("tolerates a row with missing fields", () => {
    expect(formFromImportRow({}, current)).toMatchObject({
      name: "",
      keywordText: "",
      dmMessage: "",
      publicReplyEnabled: false,
      publicReplyMessages: [""],
      openingDmEnabled: false,
      openingDmMessage: "",
      openingDmButtonLabel: "",
      trackedDestinationUrl: "",
      linkOpen: false,
    });
  });

  it("keeps a given opening button label", () => {
    expect(formFromImportRow({ openingDmMessage: "o", openingDmButtonLabel: "Mine" }, current).openingDmButtonLabel).toBe("Mine");
    expect(formFromImportRow({ openingDmButtonLabel: "Mine" }, current)).toMatchObject({
      openingDmEnabled: false,
      openingDmButtonLabel: "Mine",
    });
  });
});

describe("campaignSentence", () => {
  it("reads a specific campaign", () => {
    expect(
      campaignSentence(
        form({ postCaption: "A very long caption that keeps on going", publicReplyEnabled: true, publicReplyMessages: [" ", "sent!"] })
      )
    ).toEqual({
      words: { text: "fridge or sheet", empty: false },
      post: { text: "“A very long caption that kee…”", empty: false },
      reply: "sent!",
      note: { text: "“here you go {link}”", empty: false },
    });
  });

  it("shows placeholders for the missing parts", () => {
    expect(campaignSentence(form({ keywordText: "", postId: null, dmMessage: "  " }))).toEqual({
      words: { text: "a keyword", empty: true },
      post: { text: "a post", empty: true },
      reply: null,
      note: { text: "a note", empty: true },
    });
  });

  it("covers the other scopes and modes", () => {
    expect(campaignSentence(form({ matchMode: "any", keywordText: "" })).words).toEqual({ text: "anything", empty: false });
    expect(campaignSentence(form({ triggerScope: "any", postId: null })).post).toEqual({ text: "any post", empty: false });
    expect(campaignSentence(form({ triggerScope: "next" })).post).toEqual({ text: "my next post", empty: false });
    expect(campaignSentence(form({ postCaption: "" })).post.text).toBe("this post");
  });

  it("hides the reply when switched off or blank", () => {
    expect(campaignSentence(form({ publicReplyMessages: ["hi"] })).reply).toBeNull();
    expect(campaignSentence(form({ publicReplyEnabled: true, publicReplyMessages: [" "] })).reply).toBeNull();
  });

  it("quotes a long DM trimmed to 26 characters", () => {
    expect(campaignSentence(form({ dmMessage: "  Thanks for commenting, here is the link {link}  " })).note.text).toBe(
      "“Thanks for commenting, her…”"
    );
  });

  it("quoteSnippet trims inside the quotes", () => {
    expect(quoteSnippet("abc", 5)).toBe("“abc”");
    expect(quoteSnippet("ab   cdef", 5)).toBe("“ab…”");
  });
});

describe("builderPreviewContent", () => {
  it("mirrors the form with display fallbacks", () => {
    expect(
      builderPreviewContent(
        form({
          postCaption: "cap",
          publicReplyEnabled: true,
          publicReplyMessages: ["", "second"],
          trackedDestinationUrl: " https://x.example ",
          linkButtonLabel: "",
          secondLinkOpen: true,
          secondaryDestinationUrl: "https://y.example",
          secondaryButtonLabel: "",
          followPromptButtonLabel: "",
          followUpDelayMinutes: 5,
        })
      )
    ).toEqual({
      caption: "cap",
      sampleComment: "fridge",
      dmTriggerEnabled: false,
      publicReplyEnabled: true,
      publicReplyMessage: "second",
      openingDmEnabled: false,
      openingDmMessage: "",
      openingDmButtonLabel: "",
      revealMessage: "here you go {link}",
      hasLink: true,
      linkButtonLabel: "Open link",
      linkUrl: "https://x.example",
      hasSecondLink: true,
      secondLinkButtonLabel: "Open link",
      requireFollow: false,
      followPromptMessage: "",
      followPromptButtonLabel: "i'm following",
      followUpEnabled: false,
      followUpMessage: "",
      followUpDelayMinutes: 5,
    });
  });

  it("hides links that are blank or folded away", () => {
    const p = builderPreviewContent(
      form({ keywordText: "", trackedDestinationUrl: "  ", secondLinkOpen: false, secondaryDestinationUrl: "https://y.example" })
    );
    expect(p).toMatchObject({ sampleComment: "", hasLink: false, linkUrl: undefined, hasSecondLink: false });
    // Labels are shown untrimmed; only an empty one falls back.
    expect(builderPreviewContent(form({ linkButtonLabel: " " })).linkButtonLabel).toBe(" ");
  });

  it("phrases the follow-up timing", () => {
    expect(followUpTimingHint(0)).toBe("Sent right after they tap through.");
    expect(followUpTimingHint(12)).toBe("Sent 12 min after they tap through.");
  });
});

describe("send hours in the builder", () => {
  it("starts at 9 to 21 in the browser's zone, UTC when it has none", () => {
    expect(defaultSendHours("Asia/Karachi")).toEqual({ start: 9, end: 21, tz: "Asia/Karachi" });
    expect(defaultSendHours("")).toEqual({ start: 9, end: 21, tz: "UTC" });
  });

  it("keeps a typed hour whole and in range", () => {
    expect(clampHour("7.9", 0, 23)).toBe(7);
    expect(clampHour("30", 0, 23)).toBe(23);
    expect(clampHour("-3", 1, 24)).toBe(1);
    expect(clampHour("", 1, 24)).toBe(1);
  });

  it("sends the chosen hours and zone", () => {
    const p = buildCampaignPayload(form({ sendHours: { start: 8, end: 22, tz: "Europe/London" } }), { username: "b", isActive: true, extras });
    expect([p.sendHoursStart, p.sendHoursEnd, p.sendHoursTz]).toEqual([8, 22, "Europe/London"]);
  });
});
