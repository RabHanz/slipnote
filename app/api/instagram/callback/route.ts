/**
 * Where Meta's login sends the owner back. Checks the signed state and that
 * the signed-in person may manage its workspace, trades the code for a token,
 * then stores the Instagram account(s) and subscribes them to webhooks.
 * Every outcome is a redirect to a page that explains it.
 */
import { NextRequest, NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { prisma } from "@/lib/db/client";
import { getBaseUrl, isUnifiedLogin } from "@/lib/env";
import { canConnectInstagramAccount } from "@/lib/instagram-accounts";
import {
  getAssignedInstagramAccounts,
  getLongLivedToken,
  getUserInfo,
  subscribeInstagramAccountToWebhooks,
} from "@/lib/meta/client";
import { encryptToken, exchangeCodeForToken, verifyOAuthState } from "@/lib/meta/oauth";
import { canManageWorkspace } from "@/lib/workspace-access";

const MAX_REASON_CHARS = 200;

export async function GET(request: NextRequest) {
  const query = request.nextUrl.searchParams;
  const baseUrl = getBaseUrl();
  const redirect = (path: string) => NextResponse.redirect(`${baseUrl}${path}`);

  const state = verifyOAuthState(query.get("state"));
  const code = query.get("code");
  if (query.get("error")) return redirect("/settings?instagram=denied");
  if (!code || !state) return redirect("/settings?instagram=invalid");

  const session = await auth();
  const userId = session?.user?.id;
  if (!userId) return redirect("/login");

  const { workspaceId } = state;
  const membership = await prisma.workspaceMember.findFirst({ where: { workspaceId, userId } });
  if (!membership || !canManageWorkspace(membership.role)) return redirect("/settings?instagram=forbidden");

  try {
    const { accessToken } = await exchangeCodeForToken(code, `${baseUrl}/api/instagram/callback`);
    return redirect(
      isUnifiedLogin()
        ? await connectUnifiedLogin(workspaceId, accessToken)
        : await connectInstagramLogin(workspaceId, accessToken)
    );
  } catch (err) {
    const reason = err instanceof Error ? err.message : "Unknown error";
    console.error("[Instagram Callback] Error:", err);
    // Self-hosters may not reach the server logs, so the reason is also kept as an event.
    await prisma.operationalEvent
      .create({
        data: {
          source: "SYSTEM",
          level: "ERROR",
          workspaceId,
          message: "Instagram connection failed",
          payload: { reason },
        },
      })
      .catch(() => {});
    return redirect(`/settings?instagram=failed&reason=${encodeURIComponent(reason.slice(0, MAX_REASON_CHARS))}`);
  }
}

/** Instagram Login: one account, its short token traded for a long-lived one that the refresh cron renews. */
async function connectInstagramLogin(workspaceId: string, shortLivedToken: string): Promise<string> {
  const { accessToken: token, expiresIn } = await getLongLivedToken(shortLivedToken);
  const info = await getUserInfo(token);
  // Webhooks and messaging use the professional account id (user_id), not the
  // app-scoped id, so that is what comment webhooks are matched against.
  const instagramId = info.user_id ?? info.id;

  const connection = await canConnectInstagramAccount({ workspaceId, instagramId });
  if (!connection.allowed) return `/settings?instagram=${connection.reason}`;

  const encryptedToken = encryptToken(token);
  const tokenExpiresAt = new Date(Date.now() + expiresIn * 1000);
  await saveAccount(instagramId, {
    workspaceId,
    username: info.username,
    name: info.name,
    accessToken: encryptedToken,
    tokenExpiresAt,
    webhookSubscribed: await subscribeToWebhooks(instagramId, token),
  });
  return "/dashboard?connected=true";
}

/**
 * Unified Login: one system-user token covers every account the owner ticked
 * during login, so each becomes its own row sharing that token. The token's
 * life is set by the login configuration, so there is no expiry for the
 * refresh cron to act on. Logging in again with more accounts ticked adds them;
 * rows already here are updated. Accounts another workspace holds, or over the
 * plan, are skipped.
 */
async function connectUnifiedLogin(workspaceId: string, token: string): Promise<string> {
  const encryptedToken = encryptToken(token);
  let connected = 0;

  for (const instagramId of await getAssignedInstagramAccounts(token)) {
    const connection = await canConnectInstagramAccount({ workspaceId, instagramId });
    if (!connection.allowed) continue;

    const info = await getUserInfo(token, instagramId);
    await saveAccount(instagramId, {
      workspaceId,
      username: info.username,
      name: info.name,
      accessToken: encryptedToken,
      tokenExpiresAt: null,
      webhookSubscribed: await subscribeToWebhooks(instagramId, token),
    });
    connected++;
  }

  return connected > 0 ? `/dashboard?connected=true&accounts=${connected}` : "/settings?instagram=no_accounts";
}

/** A failed subscription doesn't stop the connect: the account is stored unsubscribed and can be resubscribed from Settings. */
async function subscribeToWebhooks(instagramId: string, token: string): Promise<boolean> {
  try {
    const subscription = await subscribeInstagramAccountToWebhooks(instagramId, token);
    return Boolean(subscription.success);
  } catch (subscriptionError) {
    console.warn("[Instagram Callback] Webhook subscription failed:", subscriptionError);
    return false;
  }
}

interface AccountFields {
  workspaceId: string;
  username: string;
  name: string | null | undefined;
  accessToken: string;
  tokenExpiresAt: Date | null;
  webhookSubscribed: boolean;
}

async function saveAccount(instagramId: string, fields: AccountFields) {
  await prisma.instagramAccount.upsert({
    where: { instagramId },
    create: { ...fields, instagramId },
    update: fields,
  });
}
