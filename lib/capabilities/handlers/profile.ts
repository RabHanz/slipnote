import { json, type CapabilityContext, type Input } from "@/lib/capabilities/core";
import { getWorkspaceInstagramAccount } from "@/lib/instagram-accounts";
import { getUserInfo } from "@/lib/meta/client";
import { decryptToken } from "@/lib/meta/oauth";


// Live profile lookup (username + avatar) for the campaign preview.
export async function GET(ctx: CapabilityContext, input: Input) {
  const workspaceId = ctx.workspaceId;

  const account = await getWorkspaceInstagramAccount(
    workspaceId,
    (input["instagramAccountId"] ?? null)
  );
  if (!account) {
    return json(
      { success: false, error: "Instagram account not connected" },
      { status: 400 }
    );
  }

  try {
    const token = decryptToken(account.accessToken);
    const info = await getUserInfo(token, account.instagramId);
    return json(
      {
        success: true,
        data: {
          username: info.username,
          name: info.name ?? null,
          profilePictureUrl: info.profile_picture_url ?? null,
        },
      },
      { headers: { "Cache-Control": "private, max-age=300" } }
    );
  } catch (err) {
    console.error("[Instagram Profile] Error:", err);
    return json(
      { success: false, error: "Failed to load profile" },
      { status: 500 }
    );
  }
}
