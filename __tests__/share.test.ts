import { describe, expect, it } from "vitest";
import { instagramPostUrl, shortcodeOf } from "@/lib/share";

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
