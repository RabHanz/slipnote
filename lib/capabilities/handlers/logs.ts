import { triggerOf } from "@/lib/spine/project";
import { json, type CapabilityContext, type Input } from "@/lib/capabilities/core";
import { prisma } from "@/lib/db/client";
import { DmStatus } from "@/app/generated/prisma/client";

export async function GET(ctx: CapabilityContext, input: Input) {
  const workspaceId = ctx.workspaceId;

  const page = Math.max(1, Number.parseInt((input["page"] ?? null) ?? "1", 10));
  const limit = Math.min(
    50,
    Math.max(1, Number.parseInt((input["limit"] ?? null) ?? "20", 10))
  );
  const status = (input["status"] ?? null);
  const instagramAccountId = (input["instagramAccountId"] ?? null);
  const skip = (page - 1) * limit;
  const parsedStatus =
    status && Object.values(DmStatus).includes(status as DmStatus)
      ? (status as DmStatus)
      : null;

  const where = {
    workspaceId,
    ...(parsedStatus ? { status: parsedStatus } : {}),
    ...(instagramAccountId && instagramAccountId !== "all"
      ? { instagramAccountId }
      : {}),
    ...(typeof input.q === "string" && input.q.trim()
      ? {
          OR: (["commenterName", "commentText", "matchedKeyword"] as const).map((field) => ({
            [field]: { contains: input.q.trim(), mode: "insensitive" as const },
          })),
        }
      : {}),
  };

  const [logs, total] = await Promise.all([
    prisma.dmLog.findMany({
      where,
      orderBy: { createdAt: "desc" },
      skip,
      take: limit,
      include: {
        automation: { select: { name: true, keywords: true } },
        instagramAccount: { select: { username: true } },
      },
    }),
    prisma.dmLog.count({ where }),
  ]);

  // What each row is (a comment, a DM, a button tap) and the post behind it, from the spine.
  const events = await prisma.journeyEvent.findMany({
    where: { workspaceId, key: { in: logs.map((l) => `match:${l.id}`) } },
    select: { key: true, mediaPermalink: true, personId: true },
  });
  const byKey = new Map(events.map((e) => [e.key, e]));
  const KIND = { comment: "Comment", message: "Message", tap: "Button tap", files_tap: "Files tap" } as const;

  return json({
    success: true,
    data: {
      logs: logs.map((l) => ({
        ...l,
        kind: KIND[triggerOf(l.commentId).kind],
        postPermalink: byKey.get(`match:${l.id}`)?.mediaPermalink ?? null,
        personId: byKey.get(`match:${l.id}`)?.personId ?? null,
      })),
      pagination: {
        page,
        limit,
        total,
        totalPages: Math.ceil(total / limit),
      },
    },
  });
}
