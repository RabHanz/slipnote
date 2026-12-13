import { describe, it, expect } from "vitest";
import { extractLead, toCsv } from "@/lib/leads";
import { renderLeadEmail } from "@/lib/email/lead-resource";

describe("lead capture", () => {
  it("finds an email inside a sentence and lowercases it", () => {
    expect(extractLead("email", "yes! Sam.O@Example.co.uk thanks")).toBe("sam.o@example.co.uk");
    expect(extractLead("email", "sam at example dot com")).toBeNull();
  });

  it("accepts phone numbers of 7 to 15 digits, keeping a leading +", () => {
    expect(extractLead("phone", "call me +44 (0)20 7946-0958")).toBe("+4402079460958");
    expect(extractLead("phone", "555 1234")).toBe("5551234");
    expect(extractLead("phone", "my number is 12")).toBeNull();
    expect(extractLead("phone", "1234567890123456789")).toBeNull();
  });

  it("writes CSV that spreadsheets cannot run as formulas", () => {
    const lines = toCsv([["value"], ['=HYPERLINK("x")'], ['a,"b"']]).split("\r\n");
    expect(lines).toEqual(['"value"', `"'=HYPERLINK(""x"")"`, '"a,""b"""', ""]);
  });

  it("renders the resource email in the account's colour, escaping what it is given", () => {
    const { html, subject } = renderLeadEmail({
      to: "a@b.co",
      fromName: "The Margin",
      color: "#22aa66",
      heading: "Here's what you asked for",
      body: "<b>hi</b>",
      links: [{ label: "Open the guide", url: "https://x.test/r/abc" }],
      accountUsername: "themarginapp",
    });
    expect(subject).toBe("Here's what you asked for");
    expect(html).toContain("background:#22aa66");
    expect(html).toContain("https://x.test/r/abc");
    expect(html).not.toContain("<b>hi</b>");
  });
});
