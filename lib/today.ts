/**
 * The Today page's words as data: one sentence for the week and what needs the
 * owner. The Today page and the get_summary tool both read this, so a person
 * and an agent see the same thing.
 */
export interface TodayInput {
  activeAutomations: number;
  instagramAccounts: { username: string; tokenExpiresAt?: string | Date | null; webhookSubscribed?: boolean }[];
  week: { matched: number; sent: number; failed: number; clicks: number; leads: number };
  pendingApprovals: number;
}

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/** The headline sentence, plain text. */
export function weekSentence(stats: TodayInput): string {
  const { matched, sent, clicks, leads } = stats.week;
  if (matched === 0) {
    return `No one has commented a keyword this week. ${
      stats.activeAutomations > 0
        ? `${plural(stats.activeAutomations, "keyword is", "keywords are")} listening.`
        : "Add a keyword to a post to start."
    }`;
  }
  return `${plural(matched, "comment", "comments")} hit a keyword. ${plural(sent, "note", "notes")} went out. ${plural(
    clicks,
    "link was opened",
    "links were opened"
  )}${leads > 0 ? `, ${plural(leads, "email", "emails")} came back.` : "."}`;
}

export interface Need {
  figure: string;
  text: string;
  action: string;
  href: string;
}

export function needsYou(stats: TodayInput): Need[] {
  const needs: Need[] = [];
  if (stats.pendingApprovals > 0) {
    needs.push({
      figure: String(stats.pendingApprovals),
      text: `${stats.pendingApprovals === 1 ? "reply waits" : "replies wait"} for your OK before going out.`,
      action: "Review",
      href: "/inbox?view=smart",
    });
  }
  if (stats.week.failed > 0) {
    needs.push({
      figure: String(stats.week.failed),
      text: `${stats.week.failed === 1 ? "note" : "notes"} failed to send this week.`,
      action: "See which",
      href: "/logs?status=FAILED",
    });
  }
  for (const account of stats.instagramAccounts) {
    if (account.webhookSubscribed === false) {
      needs.push({
        figure: "!",
        text: `@${account.username} is not receiving comments yet.`,
        action: "Check",
        href: "/diagnostics",
      });
    }
    if (account.tokenExpiresAt) {
      const daysLeft = Math.ceil(
        (new Date(account.tokenExpiresAt).getTime() - Date.now()) / 86_400_000,
      );
      if (daysLeft <= 14) {
        needs.push({
          figure: String(Math.max(daysLeft, 0)),
          text: `${daysLeft === 1 ? "day" : "days"} until @${account.username} needs reconnecting.`,
          action: "Reconnect",
          href: "/settings",
        });
      }
    }
  }
  if (stats.instagramAccounts.length > 0 && stats.activeAutomations === 0) {
    needs.push({
      figure: "0",
      text: "keywords are listening, so comments get no reply.",
      action: "Add one",
      href: "/campaigns/new",
    });
  }
  return needs;
}
