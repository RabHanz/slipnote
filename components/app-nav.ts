/**
 * The app's map, built around the job: a keyword on a post, the conversations
 * it starts, the people it finds, and what you send them. Each section owns
 * the routes listed in `pages`; the first one is where the section opens.
 * Settings and Diagnostics live in the account menu, not the main navigation.
 */

export interface NavPage {
  label: string;
  href: string;
}

export interface NavSection {
  label: string;
  short: string;
  href: string;
  pages: NavPage[];
}

export const sections: NavSection[] = [
  {
    label: "Today",
    short: "Today",
    href: "/dashboard",
    pages: [{ label: "Today", href: "/dashboard" }],
  },
  {
    label: "Keywords",
    short: "Keywords",
    href: "/campaigns",
    pages: [
      { label: "Keywords", href: "/campaigns" },
      { label: "Funnel", href: "/funnel" },
      { label: "Post reach", href: "/overview" },
    ],
  },
  {
    label: "Conversations",
    short: "Chats",
    href: "/inbox",
    pages: [
      { label: "Inbox", href: "/inbox" },
      { label: "Delivery log", href: "/logs" },
    ],
  },
  {
    label: "People",
    short: "People",
    href: "/leads",
    pages: [{ label: "People", href: "/leads" }],
  },
  {
    label: "Send",
    short: "Send",
    href: "/broadcasts",
    pages: [{ label: "Send", href: "/broadcasts" }],
  },
];

export const accountPages: NavPage[] = [
  { label: "Settings", href: "/settings" },
  { label: "Integrations", href: "/settings/integrations" },
  { label: "Notifications", href: "/settings/notifications" },
  { label: "Diagnostics", href: "/diagnostics" },
];

const titles: Record<string, string> = {
  "/campaigns/new": "New keyword",
  "/campaigns/import": "Import keywords",
  "/automations/new": "New keyword",
  "/settings": "Settings",
  "/settings/integrations": "Integrations",
  "/settings/notifications": "Notifications",
  "/diagnostics": "Diagnostics",
};

const matches = (pathname: string, href: string) =>
  pathname === href || pathname.startsWith(href + "/");

export function sectionFor(pathname: string): NavSection | null {
  return (
    sections.find((s) => s.pages.some((p) => matches(pathname, p.href))) ??
    (/^\/(automations|posts)\b/.test(pathname) ? sections[1] : null) ??
    (matches(pathname, "/people") ? (sections.find((s) => s.label === "People") ?? null) : null)
  );
}

export function titleFor(pathname: string): string {
  if (titles[pathname]) return titles[pathname];
  if (/^\/campaigns\/[^/]+\/edit$/.test(pathname)) return "Edit keyword";
  if (/^\/campaigns\/[^/]+$/.test(pathname)) return "Keyword";
  if (pathname.startsWith("/posts/")) return "Post";
  if (pathname.startsWith("/people/")) return "Person";
  if (pathname.startsWith("/settings/account")) return "Account";
  const section = sectionFor(pathname);
  const page = section?.pages.find((p) => matches(pathname, p.href));
  return page?.label ?? section?.label ?? "Slipnote";
}

export function isActive(pathname: string, href: string): boolean {
  return matches(pathname, href);
}
