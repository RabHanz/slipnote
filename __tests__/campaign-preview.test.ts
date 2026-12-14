import { describe, expect, it, vi } from "vitest";
import { createElement, type ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import CampaignPreview, { type PreviewTab } from "../components/campaign-preview";

type Props = Parameters<typeof CampaignPreview>[0];

const base: Props = {
  tab: "dm",
  onTabChange: () => {},
  username: "brand",
  avatarUrl: null,
  postThumb: null,
  caption: "",
  sampleComment: "",
  dmTriggerEnabled: false,
  publicReplyEnabled: false,
  publicReplyMessage: "",
  openingDmEnabled: false,
  openingDmMessage: "",
  openingDmButtonLabel: "",
  revealMessage: "",
  hasLink: false,
  linkButtonLabel: "",
  hasSecondLink: false,
  secondLinkButtonLabel: "",
  requireFollow: false,
  followPromptMessage: "",
  followPromptButtonLabel: "",
  followUpEnabled: false,
  followUpMessage: "",
};

const render = (patch: Partial<Props>) => renderToStaticMarkup(createElement(CampaignPreview, { ...base, ...patch }));

const CASES: Record<string, Partial<Props>> = {
  empty: {},
  "everything on": {
    postThumb: "https://cdn.test/p.jpg",
    sampleComment: "LINK",
    publicReplyEnabled: true,
    publicReplyMessage: "check DMs",
    openingDmEnabled: true,
    openingDmMessage: "Hey {username}!",
    openingDmButtonLabel: "Send it",
    revealMessage: "Here {username}: {link}",
    hasLink: true,
    linkButtonLabel: "Shop",
    hasSecondLink: true,
    secondLinkButtonLabel: "Size guide",
    requireFollow: true,
    followPromptMessage: "Follow first {username}",
    followPromptButtonLabel: "Done",
    followUpEnabled: true,
    followUpMessage: "Thanks {username}",
    followUpDelayMinutes: 90,
  },
  "placeholders and defaults": {
    publicReplyEnabled: true,
    openingDmEnabled: true,
    requireFollow: true,
    followUpEnabled: true,
    followUpMessage: "   ",
    revealMessage: "Link: {link}",
    hasLink: true,
    hasSecondLink: true,
  },
  "inline link with a URL": { revealMessage: "Go {link} now", linkUrl: "https://shop.test" },
  "inline link without a URL": { revealMessage: "Go {link} now" },
  "has link, no token": { revealMessage: "No token", hasLink: true },
  "dm trigger, comment tab": { dmTriggerEnabled: true, tab: "comments", openingDmEnabled: true, sampleComment: "GUIDE" },
  "dm trigger, dm tab": { dmTriggerEnabled: true, tab: "dmTrigger", openingDmEnabled: true, sampleComment: "GUIDE" },
  "dm tab without the trigger": { dmTriggerEnabled: false, tab: "dmTrigger" },
};

describe("campaign preview", () => {
  it.each(Object.entries(CASES))("renders %s", (_name, patch) => {
    expect(render(patch)).toMatchSnapshot();
  });

  it.each([
    [5, "5 min later"],
    [59, "59 min later"],
    [60, "1 h later"],
    [150, "3 h later"],
    [1439, "24 h later"],
    [1440, "1 d later"],
    [3000, "2 d later"],
  ])("labels a %i-minute follow-up delay", (minutes, label) => {
    expect(render({ followUpEnabled: true, followUpDelayMinutes: minutes })).toContain(`>${label}</p>`);
  });

  it("hides the delay label at zero or unset", () => {
    expect(render({ followUpEnabled: true, followUpDelayMinutes: 0 })).not.toContain("later");
    expect(render({ followUpEnabled: true })).not.toContain("later");
  });

  it("switches tabs through onTabChange", () => {
    const onTabChange = vi.fn<(tab: PreviewTab) => void>();
    const tree = CampaignPreview({ ...base, dmTriggerEnabled: true, onTabChange }) as ReactElement<{ children: unknown }>;
    const buttons: Array<{ props: { onClick: () => void } }> = [];
    const walk = (n: unknown) => {
      if (!n || typeof n !== "object") return;
      if (Array.isArray(n)) return n.forEach(walk);
      const el = n as { type: unknown; props: { children?: unknown; onClick?: () => void } };
      if (el.type === "button") buttons.push(el as { props: { onClick: () => void } });
      // Expand plain function components so the tabs are found wherever they live.
      if (typeof el.type === "function") return walk((el.type as (p: unknown) => unknown)(el.props));
      walk(el.props?.children);
    };
    walk(tree);
    buttons.forEach((b) => b.props.onClick());
    expect(onTabChange.mock.calls).toEqual([["comments"], ["dmTrigger"]]);
  });

  it("fills {USERNAME} and {Link} in any case, as the sent DM does", () => {
    const html = render({ revealMessage: "Hi {USERNAME}, {Link}", hasLink: true, linkButtonLabel: "Shop", followUpEnabled: true, followUpMessage: "Bye {Username}" });
    expect(html).toContain("Hi username,</p>");
    expect(html).toContain(">Shop</p>");
    expect(html).toContain("Bye username");
    expect(render({ revealMessage: "Go {LINK}", linkUrl: "https://s.test/$&" })).toContain("Go https://s.test/$&");
  });
});

