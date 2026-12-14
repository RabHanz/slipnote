import { describe, expect, it } from "vitest";
import { NextRequest } from "next/server";
import { instagramPostUrl, shortcodeOf } from "@/lib/share";
import { GET } from "../app/share/route";

describe("share sheet links", () => {
  it("finds the post link wherever the sharing app put it", () => {
    expect(instagramPostUrl(null, "Look at this https://www.instagram.com/reel/DAbc_12-x/?igsh=xyz")).toBe(
      "https://www.instagram.com/p/DAbc_12-x/"
    );
    expect(instagramPostUrl("https://instagram.com/p/C1/")).toBe("https://www.instagram.com/p/C1/");
    expect(instagramPostUrl("https://www.instagram.com/someone/p/C2/")).toBe("https://www.instagram.com/p/C2/");
    expect(instagramPostUrl("https://example.com/p/C3/", "no link here")).toBeNull();
  });

  it("matches a reel link to the same post's permalink", () => {
    expect(shortcodeOf("https://www.instagram.com/reel/XYZ/")).toBe(shortcodeOf("https://www.instagram.com/p/XYZ/"));
  });
});

describe("the share sheet route", () => {
  const share = (query: string) => GET(new NextRequest(`https://slipnote.test/share${query}`));

  it("opens a new keyword with the shared post picked, as a 303", () => {
    const res = share("?title=Hi&text=" + encodeURIComponent("Look https://www.instagram.com/reel/DAbc_12-x/?igsh=1"));
    expect(res.status).toBe(303);
    expect(res.headers.get("location")).toBe(
      "https://slipnote.test/campaigns/new?post=" + encodeURIComponent("https://www.instagram.com/p/DAbc_12-x/")
    );
  });

  it("takes the url field before the text and title", () => {
    const res = share(
      "?url=" + encodeURIComponent("https://instagram.com/p/FIRST/") +
        "&text=" + encodeURIComponent("https://instagram.com/p/SECOND/") +
        "&title=" + encodeURIComponent("https://instagram.com/p/THIRD/")
    );
    expect(res.headers.get("location")).toContain(encodeURIComponent("https://www.instagram.com/p/FIRST/"));
  });

  it("opens a blank new keyword for anything that isn't a post", () => {
    for (const q of ["", "?url=https%3A%2F%2Fexample.com%2Fp%2FX%2F", "?text=hello"]) {
      const res = share(q);
      expect(res.status).toBe(303);
      expect(res.headers.get("location")).toBe("https://slipnote.test/campaigns/new");
    }
  });
});
