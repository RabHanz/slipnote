import { json, type CapabilityContext, type Input } from "@/lib/capabilities/core";
import { prisma } from "@/lib/db/client";
import { getWorkspaceInstagramAccount } from "@/lib/instagram-accounts";
import { MetaApiError, subscribeInstagramAccountToWebhooks } from "@/lib/meta/client";
import { decryptToken } from "@/lib/meta/oauth";


// Ask Instagram again for every event this app uses (comments, DMs, taps,
// story mentions...). Safe to press any time.
export async function POST(ctx: CapabilityContext, input: Input) {
  const workspaceId = ctx.workspaceId;
  const { id } = input;
  const account = await getWorkspaceInstagramAccount(workspaceId, id);
  if (!account || account.id !== id) {
    return json({ success: false, error: "Not found" }, { status: 404 });
  }
  try {
    const result = await subscribeInstagramAccountToWebhooks(
      account.instagramId,
      decryptToken(account.accessToken)
    );
    await prisma.instagramAccount.update({
      where: { id },
      data: { webhookSubscribed: true },
    });
    return json({ success: true, data: result });
  } catch (error) {
    return json(
      {
        success: false,
        error: error instanceof MetaApiError ? error.message : "Instagram did not answer.",
      },
      { status: 502 }
    );
  }
}
