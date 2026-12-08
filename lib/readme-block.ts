import { capabilities } from "@/lib/capabilities/registry";
import { EVENT_TYPES } from "@/lib/spine/types";
import { WEBHOOK_EVENTS } from "@/lib/webhooks";

/**
 * The part of the README that is written from the code: what the app can do
 * (one line per capability, the same list people and agents share), the events
 * it records and the webhook events it sends. `npm run readme` rewrites it and
 * __tests__/readme.test.ts fails when the README has drifted from the code.
 */
export const README_START = "<!-- generated:capabilities:start (npm run readme) -->";
export const README_END = "<!-- generated:capabilities:end -->";

export function renderReadmeBlock(): string {
  const byArea = new Map<string, string[]>();
  for (const c of capabilities()) {
    byArea.set(c.area, [...(byArea.get(c.area) ?? []), `${c.title} (\`${c.tool}\`)`]);
  }
  const areas = [...byArea.entries()].map(([area, items]) => `- **${area}** (${items.length}): ${items.join("; ")}.`);
  return [
    README_START,
    `${capabilities().length} capabilities, each one available in the app, over REST (\`/api/v1\`), over MCP (\`/mcp\`) and in the \`slipnote\` CLI:`,
    "",
    ...areas,
    "",
    `**Events recorded on the spine** (${EVENT_TYPES.length}): ${EVENT_TYPES.map((t) => `\`${t}\``).join(", ")}.`,
    "",
    `**Signed webhook events** (${WEBHOOK_EVENTS.length}): ${WEBHOOK_EVENTS.map((t) => `\`${t}\``).join(", ")}.`,
    README_END,
  ].join("\n");
}

/** The README with its generated block replaced. Throws when the markers are missing. */
export function withReadmeBlock(readme: string): string {
  const start = readme.indexOf(README_START);
  const end = readme.indexOf(README_END);
  if (start < 0 || end < start) throw new Error("README.md has lost its generated:capabilities markers");
  return readme.slice(0, start) + renderReadmeBlock() + readme.slice(end + README_END.length);
}
