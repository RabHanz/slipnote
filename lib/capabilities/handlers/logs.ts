import { triggerOf } from "@/lib/spine/project";
import { json, type CapabilityContext, type Input } from "@/lib/capabilities/core";
import { prisma } from "@/lib/db/client";
import { DmStatus } from "@/app/generated/prisma/client";

const KIND = { comment: "Comment", message: "Message", tap: "Button tap", files_tap: "Files tap" } as const;
const SEARCHED = ["commenterName", "commentText", "matchedKeyword"] as const;

/** A whole number from the query, `fallback` when it is missing or not a number. */
function intParam(value: unknown, fallback: number) {
  const n = Number.parseInt(String(value ?? fallback), 10);
  return Number.isNaN(n) ? fallback : n;
}

/** One page of the DM log, newest first, each row labelled with what triggered it. */
export async function GET(ctx: CapabilityContext, input: Input) {
  const { workspaceId } = ctx;
  const page = Math.max(1, intParam(input.page, 1));
  const limit = Math.min(50, Math.max(1, intParam(input.limit, 20)));
  const status = Object.values(DmStatus).includes(input.status) ? (input.status as DmStatus) : null;
  const account = input.instagramAccountId && input.instagramAccountId !== "all" ? input.instagramAccountId : null;
  const search = typeof input.q === "string" ? input.q.trim() : "";

  const where = {
    workspaceId,
    ...(status && { status }),
    ...(account && { instagramAccountId: account }),
    ...(search && {
      OR: SEARCHED.map((field) => ({ [field]: { contains: search, mode: "insensitive" as const } })),
    }),
  };

  const [logs, total] = await Promise.all([
    prisma.dmLog.findMany({
      where,
      orderBy: { createdAt: "desc" },
      skip: (page - 1) * limit,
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
  const eventByKey = new Map(events.map((e) => [e.key, e]));

  return json({
    success: true,
    data: {
      logs: logs.map((l) => {
        const event = eventByKey.get(`match:${l.id}`);
        return {
          ...l,
          kind: KIND[triggerOf(l.commentId).kind],
          postPermalink: event?.mediaPermalink ?? null,
          personId: event?.personId ?? null,
        };
      }),
      pagination: { page, limit, total, totalPages: Math.ceil(total / limit) },
    },
  });
}
