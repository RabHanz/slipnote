import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "@/app/generated/prisma/client";

const globalForPrisma = globalThis as unknown as {
  prisma?: PrismaClient;
};

type DmLogArgs = { data?: { status?: unknown }; create?: { status?: unknown }; update?: { status?: unknown } };

/**
 * Every write to the delivery log lands here, once, instead of at the two dozen
 * sites in the worker that make one: the row is projected onto the event spine
 * (lib/spine), which records what happened and publishes the webhooks. A row
 * written as FAILED also tells the owner. Never awaited by the write, never throws.
 */
function afterDmLogWrite(base: PrismaClient, operation: string, args: DmLogArgs, result: unknown) {
  const id = (result as { id?: string } | null)?.id;
  if (!id) return;
  const written = (operation === "upsert" ? args.update?.status ?? args.create?.status : args.data?.status) as string | undefined;
  const work = (async () => {
    const row = await base.dmLog.findUnique({ where: { id } });
    if (!row) return;
    const { projectDmLog } = await import("@/lib/spine/record");
    await projectDmLog(row);
    if (written === "FAILED") {
      const { notifyWorkspace } = await import("@/lib/notify");
      await notifyWorkspace(
        row.workspaceId,
        "failures",
        {
          title: "A reply did not send",
          body: `${row.commenterName ? `@${row.commenterName}` : "Someone"} commented${row.matchedKeyword ? ` "${row.matchedKeyword}"` : ""} and the DM failed${row.errorMessage ? `: ${row.errorMessage}` : ""}.`,
          url: "/logs",
          tag: "failures",
        },
        "failures"
      );
    }
  })().catch(() => undefined);
  void import("@/lib/spine/record").then(({ trackSpineWork }) => trackSpineWork(work)).catch(() => undefined);
}

function createPrismaClient() {
  const databaseUrl = process.env.DATABASE_URL;
  if (!databaseUrl) {
    throw new Error("DATABASE_URL environment variable is required");
  }

  const base = new PrismaClient({
    adapter: new PrismaPg(databaseUrl),
  });
  // A query extension leaves the client's shape unchanged, so it stays a PrismaClient for every caller.
  return base.$extends({
    query: {
      dmLog: {
        async $allOperations({ operation, args, query }) {
          const result = await query(args);
          if (operation === "create" || operation === "update" || operation === "upsert") {
            afterDmLogWrite(base, operation, args as never, result);
          }
          return result;
        },
      },
    },
  }) as unknown as PrismaClient;
}

export function getPrisma(): PrismaClient {
  if (!globalForPrisma.prisma) {
    globalForPrisma.prisma = createPrismaClient();
  }

  return globalForPrisma.prisma;
}

export const prisma = new Proxy({} as PrismaClient, {
  get(_target, prop, receiver) {
    return Reflect.get(getPrisma(), prop, receiver);
  },
});
