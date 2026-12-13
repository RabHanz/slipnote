import { json, type CapabilityContext, type Input } from "@/lib/capabilities/core";
import { getWorkspaceInstagramAccount } from "@/lib/instagram-accounts";
import { getAllUserMedia, getUserMedia } from "@/lib/meta/client";
import { decryptToken } from "@/lib/meta/oauth";

export async function GET(ctx: CapabilityContext, input: Input) {
  const workspaceId = ctx.workspaceId;

  const account = await getWorkspaceInstagramAccount(
    workspaceId,
    (input["instagramAccountId"] ?? null)
  );

  if (!account) {
    return json(
      {
        success: false,
        error: "Instagram account not connected. Please connect your account first.",
      },
      { status: 400 }
    );
  }

  try {
    const accessToken = decryptToken(account.accessToken);

    // `all=true` paginates the full library (for the campaign post picker);
    // otherwise return a single recent page.
    const loadAll = (input["all"] ?? null) === "true";
    let posts;
    if (loadAll) {
      posts = await getAllUserMedia(accessToken, 300, account.instagramId);
    } else {
      const limitParam = (input["limit"] ?? null);
      const parsedLimit = limitParam ? Number.parseInt(limitParam, 10) : 25;
      const limit = Number.isFinite(parsedLimit)
        ? Math.min(Math.max(parsedLimit, 1), 50)
        : 25;
      posts = await getUserMedia(accessToken, limit, account.instagramId);
    }

    return json({ success: true, data: posts });
  } catch (err) {
    console.error("[Instagram Posts] Error:", err);
    return json(
      { success: false, error: "Failed to fetch Instagram posts" },
      { status: 500 }
    );
  }
}
