import { raw, type CapabilityContext, type Input } from "@/lib/capabilities/core";
import { prisma } from "@/lib/db/client";


const cell = (v: unknown) => `"${String(v ?? "").replace(/"/g, '""')}"`;

/**
 * Everyone who has written to or been answered by your accounts, as CSV.
 * The igsid column is what Meta Ads Manager takes for an Instagram custom audience.
 */
export async function GET(ctx: CapabilityContext, input: Input) {
  const workspaceId = ctx.workspaceId;
  const tag = (input["tag"] ?? null)?.toLowerCase() || null;
  const contacts = await prisma.contact.findMany({
    where: { instagramAccount: { workspaceId }, ...(tag ? { tags: { has: tag } } : {}) },
    select: {
      igsid: true,
      username: true,
      tags: true,
      fields: true,
      lastInboundAt: true,
      instagramAccount: { select: { username: true } },
    },
    orderBy: { createdAt: "asc" },
  });
  const rows = [
    ["account", "igsid", "username", "tags", "fields", "last_message_at"].join(","),
    ...contacts.map((c) =>
      [
        cell(c.instagramAccount.username),
        cell(c.igsid),
        cell(c.username),
        cell(c.tags.join(" ")),
        cell(JSON.stringify(c.fields ?? {})),
        cell(c.lastInboundAt?.toISOString() ?? ""),
      ].join(",")
    ),
  ];
  return raw(rows.join("\n"), "text/csv; charset=utf-8", `contacts${tag ? `-${tag}` : ""}.csv`);
}
