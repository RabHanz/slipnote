import { beforeEach, describe, expect, it, vi } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

// The picker's state, seeded in the order it is declared: the library, the shared-post match, then the grid's search, hover and batch limit.
const { seeded } = vi.hoisted(() => ({ seeded: [] as unknown[] }));
vi.mock("react", async (importOriginal) => {
  const actual = await importOriginal<typeof import("react")>();
  return {
    ...actual,
    useState: (initial: unknown) => (seeded.length ? [seeded.shift(), () => {}] : actual.useState(initial)),
  };
});

import PostPicker from "../components/post-picker";
import { findSharedPost, postLibraryCacheKey, postLibraryUrl, postThumb, searchPosts } from "../lib/posts/library";

type Post = { id: string; caption?: string; media_type: string; media_url?: string; thumbnail_url?: string; permalink?: string; timestamp: string };

const post = (n: number, patch: Partial<Post> = {}): Post => ({
  id: `p${n}`,
  caption: `Caption number ${n}`,
  media_type: "IMAGE",
  media_url: `https://cdn/p${n}.jpg`,
  permalink: `https://ig.test/p/CODE${n}/`,
  timestamp: "2026-12-01T12:00:00Z",
  ...patch,
});

interface Seed {
  posts?: Post[];
  loading?: boolean;
  error?: string | null;
  query?: string;
  hovered?: string | null;
  shown?: number;
  preselect?: "pending" | "done" | "missing";
}

function render(seed: Seed, props: Partial<Parameters<typeof PostPicker>[0]> = {}) {
  seeded.length = 0;
  const library = seed.loading
    ? { status: "loading" }
    : seed.error
      ? { status: "error", message: seed.error }
      : { status: "ready", posts: seed.posts ?? [] };
  seeded.push(library, seed.preselect ?? "done", seed.query ?? "", seed.hovered ?? null, seed.shown ?? 60);
  const html = renderToStaticMarkup(createElement(PostPicker, { selectedPostId: null, onSelect: () => {}, ...props }));
  // Whitespace inside a class list means nothing to the browser.
  return html.replace(/class="([^"]*)"/g, (_, list: string) => `class="${list.trim().split(/\s+/).join(" ")}"`);
}

beforeEach(() => {
  seeded.length = 0;
});

describe("post picker", () => {
  it("shows eight placeholder tiles while loading", () => {
    expect(render({ loading: true })).toMatchSnapshot();
  });

  it("shows the error with a hint to connect", () => {
    expect(render({ error: "Failed to load posts" })).toMatchSnapshot();
  });

  it("says when the account has no posts", () => {
    expect(render({})).toMatchSnapshot();
  });

  it("renders the grid: selected, used, playing reel, no image, and a used post that is selected", () => {
    const html = render(
      {
        posts: [
          post(1),
          post(2),
          post(3, { media_type: "VIDEO", media_url: "https://cdn/v3.mp4", thumbnail_url: "https://cdn/t3.jpg" }),
          post(4, { media_url: undefined, caption: undefined }),
          post(5, { media_type: "VIDEO", media_url: undefined }),
          post(6, { caption: "x".repeat(80) }),
        ],
        hovered: "p3",
      },
      { selectedPostId: "p1", usedPostIds: { p1: "Old one", p2: "Fridge sheet", p3: "Reel deal" } }
    );
    expect(html).toMatchSnapshot();
    expect(html).toContain('title="Already used by &quot;Fridge sheet&quot;"');
    expect(html).toContain("<video");
    expect(html).toContain("No image");
    expect(html).toContain("Already used");
  });

  it("filters by caption and reveals the grid in batches", () => {
    const many = Array.from({ length: 130 }, (_, i) => post(i, { caption: i % 2 ? "Reel about soup" : "Fridge sheet" }));
    const all = render({ posts: many });
    expect(all.match(/<button type="button"/g)).toHaveLength(61);
    expect(all).toContain("Show 60 more");
    expect(all).toContain(">130<");
    const soup = render({ posts: many, query: " SOUP ", shown: 60 });
    expect(soup.match(/aria-pressed/g)).toHaveLength(60);
    expect(soup).toContain("Show 5 more");
    const more = render({ posts: many, shown: 120 });
    expect(more).toContain("Show 10 more");
    expect(render({ posts: many, shown: 180 })).not.toContain("more</button>");
    expect(render({ posts: many, query: "pizza" })).toMatchSnapshot();
  });

  it("warns when a shared post is not on this account", () => {
    const html = render({ posts: [post(1)], preselect: "missing" }, { preselectUrl: "https://ig.test/p/NOPE/" });
    expect(html).toContain('role="status"');
    expect(html).toContain("The post you shared isn&#x27;t on this account.");
  });
});

describe("post library rules", () => {
  it("asks for the whole library, per account, and caches per account", () => {
    expect(postLibraryUrl("acct1")).toBe("/api/instagram/posts?instagramAccountId=acct1&all=true");
    expect(postLibraryUrl(null)).toBe("/api/instagram/posts?all=true");
    expect(postLibraryCacheKey("acct1")).toBe("ig-posts:acct1");
    expect(postLibraryCacheKey(undefined)).toBe("ig-posts:default");
  });

  it("searches captions without case or surrounding spaces", () => {
    const posts = [post(1, { caption: "Fridge SHEET" }), post(2, { caption: undefined }), post(3, { caption: "soup" })];
    expect(searchPosts(posts, "  sheet ").map((p) => p.id)).toEqual(["p1"]);
    expect(searchPosts(posts, "   ")).toBe(posts);
  });

  it("finds a shared post by its shortcode, whatever the link's form", () => {
    const posts = [post(1, { permalink: "https://www.instagram.com/p/ABC123/" }), post(2, { permalink: "https://www.instagram.com/reel/XYZ9/" })];
    expect(findSharedPost(posts, "https://instagram.com/reel/XYZ9/?igsh=abc")?.id).toBe("p2");
    expect(findSharedPost(posts, "https://www.instagram.com/p/NOPE/")).toBeUndefined();
    expect(findSharedPost(posts, "not a link")).toBeUndefined();
    expect(findSharedPost(posts, null)).toBeUndefined();
  });

  it("uses a video's cover before its file", () => {
    expect(postThumb(post(1, { thumbnail_url: "t", media_url: "m" }))).toBe("t");
    expect(postThumb(post(1, { media_url: "m" }))).toBe("m");
  });
});
