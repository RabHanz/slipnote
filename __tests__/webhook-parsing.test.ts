/**
 * Webhook parsing and verification: the edge cases webhook.test.ts does not
 * reach (secret selection, field fallbacks, kind precedence, postbacks).
 */

import { createHmac } from "crypto";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  parseCommentEvents,
  parseMessageEvents,
  parsePostbackEvents,
  parseReadEvents,
  verifyWebhookSignature,
} from "../lib/meta/webhook";

const ME = "ig_me";
const THEM = "ig_them";

const sign = (body: string, secret: string) =>
  "sha256=" + createHmac("sha256", secret).update(body).digest("hex");

function withSecrets(facebook: string, instagram: string) {
  vi.stubEnv("FACEBOOK_APP_SECRET", facebook);
  vi.stubEnv("INSTAGRAM_APP_SECRET", instagram);
}

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("verifyWebhookSignature: secrets", () => {
  const body = '{"object":"instagram"}';

  it("accepts a signature made with the Instagram app secret alone", () => {
    withSecrets("", "ig_secret");
    expect(verifyWebhookSignature(body, sign(body, "ig_secret"))).toBe(true);
  });

  it("accepts a signature made with either secret when both are set", () => {
    withSecrets("fb_secret", "ig_secret");
    expect(verifyWebhookSignature(body, sign(body, "fb_secret"))).toBe(true);
    expect(verifyWebhookSignature(body, sign(body, "ig_secret"))).toBe(true);
    expect(verifyWebhookSignature(body, sign(body, "other"))).toBe(false);
  });

  it("throws when no secret is configured", () => {
    withSecrets("", "");
    expect(() => verifyWebhookSignature(body, sign(body, "x"))).toThrow(
      "FACEBOOK_APP_SECRET or INSTAGRAM_APP_SECRET is required to verify webhooks"
    );
  });

  it("rejects a missing signature before it looks for a secret", () => {
    withSecrets("", "");
    expect(verifyWebhookSignature(body, null)).toBe(false);
    expect(verifyWebhookSignature(body, "")).toBe(false);
  });

  it("rejects a signature of the wrong length without throwing", () => {
    withSecrets("fb_secret", "");
    expect(verifyWebhookSignature(body, "sha256=abc")).toBe(false);
    expect(verifyWebhookSignature(body, sign(body, "fb_secret") + "00")).toBe(false);
  });

  it("compares the hex exactly (uppercase or a missing prefix fails)", () => {
    withSecrets("fb_secret", "");
    const good = sign(body, "fb_secret");
    expect(verifyWebhookSignature(body, "sha256=" + good.slice(7).toUpperCase())).toBe(false);
    expect(verifyWebhookSignature(body, good.slice(7))).toBe(false);
  });
});

describe("parseCommentEvents: field fallbacks", () => {
  const change = (value: Record<string, unknown>, field = "comments") => ({
    object: "instagram",
    entry: [{ id: ME, time: 1, changes: [{ field, value }] }],
  });

  it("falls back to comment_id and media_id, and defaults text to empty", () => {
    const [event] = parseCommentEvents(
      change({ comment_id: "c1", media_id: "m1", from: { id: THEM } })
    );
    expect(event).toEqual({
      instagramAccountId: ME,
      commentId: "c1",
      commentText: "",
      commenterId: THEM,
      commenterName: undefined,
      mediaId: "m1",
      originalMediaId: undefined,
    });
    expect("live" in event).toBe(false);
  });

  it("prefers id and media.id over the fallbacks", () => {
    const [event] = parseCommentEvents(
      change({ id: "c1", comment_id: "c2", media: { id: "m1" }, media_id: "m2", from: { id: THEM } })
    );
    expect(event).toMatchObject({ commentId: "c1", mediaId: "m1" });
  });

  it("compares the original media id with the resolved media id", () => {
    const same = parseCommentEvents(
      change({ id: "c1", media_id: "m1", media: { original_media_id: "m1" }, from: { id: THEM } })
    );
    expect(same[0].originalMediaId).toBeUndefined();
    const boosted = parseCommentEvents(
      change({ id: "c1", media_id: "ad1", media: { original_media_id: "post1" }, from: { id: THEM } })
    );
    expect(boosted[0]).toMatchObject({ mediaId: "ad1", originalMediaId: "post1" });
  });

  it("keeps the comment a reply answers", () => {
    expect(parseCommentEvents(change({ id: "c2", parent_id: "c1", media_id: "m1", from: { id: THEM } }))[0].parentId).toBe("c1");
    expect(parseCommentEvents(change({ id: "c1", media_id: "m1", from: { id: THEM } }))[0]).not.toHaveProperty("parentId");
  });

  it("drops a comment missing its id, media, commenter or account", () => {
    expect(parseCommentEvents(change({ media: { id: "m" }, from: { id: THEM } }))).toEqual([]);
    expect(parseCommentEvents(change({ id: "c", from: { id: THEM } }))).toEqual([]);
    expect(parseCommentEvents(change({ id: "c", media: { id: "m" } }))).toEqual([]);
    expect(
      parseCommentEvents({
        object: "instagram",
        entry: [{ id: "", time: 1, changes: [{ field: "comments", value: { id: "c", media: { id: "m" }, from: { id: THEM } } }] }],
      })
    ).toEqual([]);
  });

  it("tolerates a payload with no entry list", () => {
    expect(parseCommentEvents({ object: "instagram" } as never)).toEqual([]);
  });
});

describe("parsePostbackEvents", () => {
  const messaging = (m: Record<string, unknown>, entry: Record<string, unknown> = { id: ME }) =>
    ({ object: "instagram", entry: [{ ...entry, time: 1, messaging: [m] }] }) as never;

  it("reads a button tap with its payload and mid", () => {
    expect(
      parsePostbackEvents(messaging({ sender: { id: THEM }, recipient: { id: ME }, postback: { mid: "p1", title: "Send", payload: "open:a1" } }))
    ).toEqual([{ instagramAccountId: ME, userId: THEM, payload: "open:a1", mid: "p1" }]);
  });

  it("uses the recipient as the account when the entry has no id", () => {
    expect(
      parsePostbackEvents(messaging({ sender: { id: THEM }, recipient: { id: "ig_other" }, postback: { payload: "x" } }, {}))
    ).toEqual([{ instagramAccountId: "ig_other", userId: THEM, payload: "x", mid: undefined }]);
  });

  it("ignores taps with no payload, no sender, from the account itself, or off Instagram", () => {
    expect(parsePostbackEvents(messaging({ sender: { id: THEM }, postback: { title: "t" } }))).toEqual([]);
    expect(parsePostbackEvents(messaging({ postback: { payload: "x" } }))).toEqual([]);
    expect(parsePostbackEvents(messaging({ sender: { id: ME }, postback: { payload: "x" } }))).toEqual([]);
    expect(parsePostbackEvents(messaging({ sender: { id: THEM }, message: { mid: "m", text: "hi" } }))).toEqual([]);
    expect(
      parsePostbackEvents({ object: "page", entry: [{ id: ME, time: 1, messaging: [{ sender: { id: THEM }, postback: { payload: "x" } }] }] })
    ).toEqual([]);
  });
});

describe("parseMessageEvents: kinds and fallbacks", () => {
  const one = (m: Record<string, unknown>, entry: Record<string, unknown> = { id: ME, time: 7 }) =>
    parseMessageEvents({
      object: "instagram",
      entry: [{ ...entry, messaging: [{ sender: { id: THEM }, recipient: { id: ME }, ...m }] }],
    } as never);

  it("trims the text and drops whitespace-only messages", () => {
    expect(one({ message: { mid: "m1", text: "  hi  " } })[0].messageText).toBe("hi");
    expect(one({ message: { mid: "m2", text: "   " } })).toEqual([]);
  });

  it("drops a message without a mid", () => {
    expect(one({ message: { text: "hi" } })).toEqual([]);
  });

  it("emits exactly the keys that are set", () => {
    const [event] = one({ message: { mid: "m1", text: "hi" } });
    expect(Object.keys(event).sort()).toEqual(["instagramAccountId", "kind", "messageId", "messageText", "senderId"]);
  });

  it("uses the recipient as the account when the entry has no id", () => {
    const [event] = one({ recipient: { id: "ig_other" }, message: { mid: "m1", text: "hi" } }, { time: 1 });
    expect(event.instagramAccountId).toBe("ig_other");
  });

  it("ranks a mention over an ad, an ad over a ref link, a ref link over a story reply", () => {
    const story = { story: { id: "s1" } };
    expect(
      one({ message: { mid: "a", text: "x", attachments: [{ type: "story_mention" }], referral: { source: "ADS", ref: "r" }, reply_to: story } })[0].kind
    ).toBe("story_mention");
    expect(one({ message: { mid: "b", text: "x", referral: { source: "ADS", ref: "r", ad_id: "ad9" }, reply_to: story } })[0]).toMatchObject({
      kind: "ad",
      ref: "r",
      adId: "ad9",
    });
    expect(one({ message: { mid: "c", text: "x", referral: { source: "IGME", ref: "r" }, reply_to: story } })[0]).toMatchObject({
      kind: "referral",
      ref: "r",
    });
    expect(one({ message: { mid: "d", text: "x", referral: { source: "IGME" }, reply_to: story } })[0].kind).toBe("story_reply");
  });

  it("keeps a textless message that carries a referral, even one without a ref", () => {
    expect(one({ message: { mid: "m1", referral: { source: "ADS", ad_id: "ad1" } } })).toEqual([
      { instagramAccountId: ME, messageId: "m1", messageText: "", senderId: THEM, kind: "ad", adId: "ad1" },
    ]);
    expect(one({ message: { mid: "m2", referral: { type: "OPEN_THREAD" } } })).toEqual([
      { instagramAccountId: ME, messageId: "m2", messageText: "", senderId: THEM, kind: "dm" },
    ]);
  });

  it("gives a ref-link opening the entry time as its id when there is no timestamp", () => {
    expect(one({ referral: { ref: "fridge" } })).toEqual([
      { instagramAccountId: ME, messageId: `ref_${THEM}_7`, messageText: "", senderId: THEM, kind: "referral", ref: "fridge" },
    ]);
  });

  it("ignores a ref-link opening with no ref, no sender, or from the account itself", () => {
    expect(one({ referral: { source: "IGME" } })).toEqual([]);
    expect(one({ sender: undefined, referral: { ref: "r" } })).toEqual([]);
    expect(one({ sender: { id: ME }, referral: { ref: "r" } })).toEqual([]);
  });

  it("reads the message, not the thread referral, when both are present", () => {
    const [event] = one({ referral: { ref: "outer" }, message: { mid: "m1", text: "hi" } });
    expect(event).toMatchObject({ kind: "dm", messageId: "m1" });
    expect("ref" in event).toBe(false);
  });
});

describe("parseReadEvents: fallbacks", () => {
  it("uses the recipient when the entry has no id and keeps a missing watermark", () => {
    expect(
      parseReadEvents({
        object: "instagram",
        entry: [{ time: 1, messaging: [{ sender: { id: THEM }, recipient: { id: ME }, read: {} }] }],
      } as never)
    ).toEqual([{ instagramAccountId: ME, userId: THEM, watermark: undefined }]);
  });

  it("ignores receipts with no sender and payloads off Instagram", () => {
    expect(
      parseReadEvents({ object: "instagram", entry: [{ id: ME, time: 1, messaging: [{ read: { watermark: 1 } }] }] })
    ).toEqual([]);
    expect(
      parseReadEvents({ object: "page", entry: [{ id: ME, time: 1, messaging: [{ sender: { id: THEM }, read: { watermark: 1 } }] }] })
    ).toEqual([]);
  });
});
