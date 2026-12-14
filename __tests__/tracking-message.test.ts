import { afterEach, describe, expect, it, vi } from "vitest";
import {
  buildTrackedUrl,
  extractFirstUrl,
  renderMessageWithoutLink,
  renderMessageWithTracking,
  replaceUrlWithTrackedPlaceholder,
} from "../lib/tracking/message";

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("extractFirstUrl", () => {
  it.each([
    ["see https://Shop.test/a?b=1, thanks", "https://shop.test/a?b=1"],
    ["(http://x.test/path)", "http://x.test/path"],
    ["go: HTTPS://x.test!!!", "https://x.test/"],
    ['"https://x.test/q"', "https://x.test/q"],
    ["[https://x.test/y]", "https://x.test/y"],
    ["<https://x.test/z>", "https://x.test/z"],
    ["first https://a.test then https://b.test", "https://a.test/"],
    ["no link here", null],
    ["ftp://x.test", null],
    ["https://", null],
    ["https://exa mple.test", "https://exa/"],
    ["https://bad_host:99999", null],
  ])("%s", (message, expected) => {
    expect(extractFirstUrl(message)).toBe(expected);
  });
});

describe("replaceUrlWithTrackedPlaceholder", () => {
  it.each([
    ["get https://x.test/a now", "https://x.test/a", "get {link} now"],
    ["twice https://x.test/a https://x.test/a", "https://x.test/a", "twice {link} https://x.test/a"],
    ["root https://x.test", "https://x.test/", "root {link}"],
    ["root https://x.test/sale", "https://x.test/", "root {link}sale"],
    ["nothing", "https://x.test/", "nothing"],
    ["keep", null, "keep"],
    ["keep", "", "keep"],
  ])("%s", (message, url, expected) => {
    expect(replaceUrlWithTrackedPlaceholder(message, url)).toBe(expected);
  });
});

describe("renderMessageWithoutLink", () => {
  it("greets by name or 'there' and drops every link token", () => {
    expect(renderMessageWithoutLink({ message: "Hi {USERNAME}, here: {link}  {Link} enjoy", commenterName: "sam" })).toBe("Hi sam, here: enjoy");
    expect(renderMessageWithoutLink({ message: "  Hi {username}! {link}", commenterName: null })).toBe("Hi there!");
    expect(renderMessageWithoutLink({ message: "Hi {username}" })).toBe("Hi there");
    expect(renderMessageWithoutLink({ message: "Hi {username}", commenterName: "" })).toBe("Hi");
  });
});

describe("buildTrackedUrl", () => {
  it("uses the given base, then the browser's origin, then NEXTAUTH_URL, then localhost", () => {
    expect(buildTrackedUrl("s1", "https://a.test/")).toBe("https://a.test/r/s1");
    vi.stubEnv("NEXTAUTH_URL", "https://env.test");
    expect(buildTrackedUrl("s1")).toBe("https://env.test/r/s1");
    vi.stubGlobal("window", { location: { origin: "https://browser.test" } });
    expect(buildTrackedUrl("s1")).toBe("https://browser.test/r/s1");
    vi.unstubAllGlobals();
    vi.stubEnv("NEXTAUTH_URL", undefined as unknown as string);
    delete process.env.NEXTAUTH_URL;
    expect(buildTrackedUrl("s1")).toBe("http://localhost:3000/r/s1");
  });
});

describe("renderMessageWithTracking", () => {
  const links = [{ slug: "abc", destinationUrl: "https://shop.test/" }, { slug: "zzz", destinationUrl: "https://other.test" }];
  const base = "https://sn.test";

  it.each([
    ["Hi {username}: {link} or {LINK}", "Hi sam: https://sn.test/r/abc or https://sn.test/r/abc"],
    ["Hi {username}: https://shop.test/ and https://shop.test/", "Hi sam: https://sn.test/r/abc and https://sn.test/r/abc"],
    ["Hi: https://shop.test and https://shop.test", "Hi: https://sn.test/r/abc and https://sn.test/r/abc"],
    ["Hi: https://shop.test/sale", "Hi: https://sn.test/r/abcsale"],
    ["Hi: https://other.test", "Hi: https://other.test"],
  ])("%s", (message, expected) => {
    expect(renderMessageWithTracking({ message, commenterName: "sam", trackedLinks: links, baseUrl: base })).toBe(expected);
  });

  it("only personalises without a tracked link", () => {
    expect(renderMessageWithTracking({ message: "Hi {username} {link}" })).toBe("Hi there {link}");
    expect(renderMessageWithTracking({ message: "Hi {username}", trackedLinks: [] })).toBe("Hi there");
  });
});

describe("fixes in the rewrite", () => {
  it("inserts a name with $ signs as typed", () => {
    expect(renderMessageWithTracking({ message: "Hi {username}", commenterName: "Ca$$h $& $'" })).toBe("Hi Ca$$h $& $'");
    expect(renderMessageWithoutLink({ message: "Hi {username}", commenterName: "$`x" })).toBe("Hi $`x");
  });

  it("leaves one space where several link tokens were", () => {
    expect(renderMessageWithoutLink({ message: "here: {link}  {Link} enjoy", commenterName: "s" })).toBe("here: enjoy");
  });
});
