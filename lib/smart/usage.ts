import { prisma } from "@/lib/db/client";
import type { ModelUsage } from "./llm";

export type UsePurpose = "brief" | "comment" | "public_reply" | "dm";

/** Keep what one model call used. Never awaited by a reply, never throws. */
export async function recordUse(
  account: { id: string; workspaceId: string },
  purpose: UsePurpose,
  ref: string | null,
  usage: ModelUsage
): Promise<void> {
  try {
    await prisma.modelUse.create({ data: { workspaceId: account.workspaceId, instagramAccountId: account.id, purpose, ref, ...usage } });
  } catch (error) {
    console.log("[smart] Model use not recorded:", error instanceof Error ? error.message : error);
  }
}
