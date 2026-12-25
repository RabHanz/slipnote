import { beforeEach, describe, expect, it, vi } from "vitest";

const { m } = vi.hoisted(() => ({ m: { rows: [] as unknown, queries: [] as { sql: string; values: unknown[] }[] } }));
vi.mock("@/lib/db/client", () => ({
  prisma: {
    $queryRaw: async (q: { sql: string; values: unknown[] }) => {
      m.queries.push(q);
      if (m.rows instanceof Error) throw m.rows;
      return m.rows;
    },
  },
}));

import { contentFromGraph, contentFromWebhook, mergeContent, previewLine } from "../lib/messaging/content";
import { describeMessages } from "../lib/messaging/recorded";

const REEL = "https://www.instagram.com/reel/AAA111/";
const CDN = "https://cdn.example.test/file";
const hook = (type: string, payload: unknown) => contentFromWebhook({ mid: "m", attachments: [{ type, payload }] });

beforeEach(() => {
  m.rows = [];
  m.queries = [];
});

describe("what Instagram says a message holds", () => {
  it("names each kind", () => {
    const files = (data: unknown) => contentFromGraph({ attachments: { data: [data] } });
    expect(files({ image_data: { url: CDN } })).toEqual({ kind: "photo", url: CDN, image: CDN });
    expect(files({ video_data: { url: CDN, preview_url: `${CDN}.jpg` } })).toEqual({ kind: "video", url: CDN, image: `${CDN}.jpg` });
    expect(files({ image_data: { url: CDN, render_as_sticker: true } })).toMatchObject({ kind: "gif" });
    expect(files({ name: "audioclip-17.mp4", file_url: CDN })).toEqual({ kind: "voice", url: CDN });
    expect(files({ name: "menu.pdf", file_url: CDN })).toEqual({ kind: "file", url: CDN, title: "menu.pdf" });
    expect(files({ generic_template: { elements: [{ title: "Hi", buttons: [{ title: "Go" }] }] } })).toMatchObject({ kind: "card", title: "Hi", buttons: ["Go"] });
    expect(contentFromGraph({ shares: { data: [{ type: "ig_reel", url: REEL, description: "Three fixes" }] } })).toEqual({ kind: "reel", title: "Three fixes", url: REEL });
    expect(contentFromGraph({ shares: { data: [{ name: "A post", link: CDN }] } })).toEqual({ kind: "post", title: "A post", url: CDN });
    expect(contentFromGraph({ story: { reply_to: { link: CDN, id: "1" } } })).toEqual({ kind: "story_reply", image: CDN });
    expect(contentFromGraph({ story: { mention: { link: CDN, id: "1" } } })).toEqual({ kind: "story_mention", image: CDN });
    expect(contentFromGraph({})).toBeUndefined();
    expect(contentFromGraph({ attachments: { data: [] }, shares: {} })).toBeUndefined();
  });

  it("never passes on an address that is not a web page", () => {
    expect(contentFromGraph({ shares: { data: [{ type: "ig_post", url: "javascript:alert(1)" }] } })).toEqual({ kind: "post", title: undefined, url: undefined });
    expect(hook("image", { url: "data:text/html,x" })).toEqual({ kind: "photo", url: undefined, image: undefined });
  });
});

describe("what the webhook said", () => {
  it("names each kind", () => {
    expect(hook("ig_reel", { url: REEL, title: "Three fixes" })).toEqual({ kind: "reel", url: REEL, title: "Three fixes" });
    expect(hook("ig_post", { url: CDN })?.kind).toBe("post");
    expect(hook("story_mention", { url: CDN })).toEqual({ kind: "story_mention", image: CDN });
    expect(hook("audio", { url: CDN })).toEqual({ kind: "voice", url: CDN });
    expect(hook("video", { url: CDN })?.kind).toBe("video");
    expect(hook("something_new", { url: CDN })?.kind).toBe("file");
    expect(hook("template", { generic: { elements: [{ title: "Your link", buttons: [{ type: "web_url", title: "Open it" }] }] } })).toMatchObject({ kind: "card", title: "Your link", buttons: ["Open it"] });
    expect(contentFromWebhook({ text: "me too", reply_to: { story: { id: "s", url: CDN } } })).toEqual({ kind: "story_reply", image: CDN });
    expect(contentFromWebhook({ text: "hi", reply_to: { mid: "x" } })).toBeUndefined();
    expect(contentFromWebhook(undefined)).toBeUndefined();
  });

  it("keeps the post's own link and takes Instagram's fresher file address", () => {
    expect(mergeContent({ kind: "post", url: CDN }, { kind: "reel", url: REEL, title: "T" })).toMatchObject({ kind: "reel", url: REEL, title: "T" });
    expect(mergeContent({ kind: "voice", url: `${CDN}/new` }, { kind: "voice", url: CDN })).toMatchObject({ url: `${CDN}/new` });
    expect(mergeContent({ kind: "photo", url: CDN }, { kind: "file", url: undefined })).toMatchObject({ kind: "photo", url: CDN });
    expect(mergeContent(undefined, { kind: "photo" })).toEqual({ kind: "photo" });
  });
});

describe("previewLine", () => {
  it("says what was sent when there are no words", () => {
    expect(previewLine("hello", { kind: "photo" })).toBe("hello");
    expect(previewLine("", { kind: "voice" })).toBe("Sent a voice message");
    expect(previewLine("", { kind: "reel", title: "Three fixes" })).toBe("Shared a reel: Three fixes");
    expect(previewLine("", { kind: "card", title: "Your link" })).toBe("Your link");
    expect(previewLine("")).toBe("Instagram doesn't show this message here");
  });
});

describe("describeMessages", () => {
  const at = "2026-12-14T10:00:00+0000";

  it("fills in from the stored webhooks of this account only, and leaves nothing blank", async () => {
    m.rows = [
      { mid: "a", message: { mid: "a", attachments: [{ type: "ig_reel", payload: { url: REEL, title: "Three fixes" } }] }, reaction: null },
      { mid: "c", message: null, reaction: { action: "react", reaction: "love", emoji: "\u2764" } },
      { mid: "d", message: null, reaction: { action: "react", emoji: "x" } },
      { mid: "d", message: null, reaction: { action: "unreact" } },
    ];
    const said = await describeMessages("ig_me", [
      { id: "a", created_time: at },
      { id: "b", created_time: at },
      { id: "c", message: "thanks", created_time: at },
      { id: "d", message: "ok", created_time: at },
    ]);
    expect(said).toEqual([
      { text: "", content: { kind: "reel", title: "Three fixes", url: REEL, image: undefined } },
      { text: "", content: { kind: "unavailable" } },
      { text: "thanks", reaction: "\u2764" },
      { text: "ok" },
    ]);
    expect(m.queries).toHaveLength(1);
    expect(m.queries[0].values).toContain("ig_me");
    expect(m.queries[0].values).toEqual(expect.arrayContaining(["a", "b", "c", "d"]));
  });

  it("still opens the thread when the stored webhooks cannot be read", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    m.rows = new Error("db down");
    expect(await describeMessages("ig_me", [{ id: "a", message: "hi", created_time: at }])).toEqual([{ text: "hi" }]);
  });

  it("asks for nothing without messages", async () => {
    expect(await describeMessages("ig_me", [])).toEqual([]);
    expect(m.queries).toEqual([]);
  });
});
