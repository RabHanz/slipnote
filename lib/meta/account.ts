import { isUnifiedLogin, requireEnv } from "@/lib/env";
import { accountNode, graphRequest, graphUrl, TokenExpiredError } from "./graph";

/**
 * The connected account itself: who it is, its token's lifetime, which
 * webhooks Meta sends us for it, and the chat profile (ice breakers, menu).
 */

export interface InstagramUser {
  /** The app-scoped id. */
  id: string;
  /**
   * The professional account id: what webhooks carry as entry.id and what
   * the messaging API sends from. Not the same as `id` on Instagram Login.
   */
  user_id?: string;
  username: string;
  name?: string;
  profile_picture_url?: string;
  /** Today's total only: Instagram keeps no history, so trends come from FollowerSnapshot. */
  followers_count?: number;
}

export interface IceBreakerQuestion {
  question: string;
  payload: string;
}

export type MenuItem = { type: "postback"; title: string; payload: string } | { type: "web_url"; title: string; url: string };

/**
 * Every webhook field this app can use. Meta refuses the whole subscription
 * when any one field is not allowed for the account or app, which is why
 * subscribing falls back to one field at a time.
 */
export const WEBHOOK_FIELDS = [
  "comments",
  "messages",
  "messaging_postbacks",
  "messaging_seen",
  "messaging_referral",
  "message_reactions",
  "message_edit",
  "mentions",
  "live_comments",
  "standby",
  "story_insights",
] as const;

/** Nothing works without these two. */
const ESSENTIAL_FIELDS = ["comments", "messages"];
/** What Meta assumes for a long-lived token when it doesn't say: 60 days. */
const LONG_LIVED_TOKEN_SECONDS = 5_184_000;
const ICE_BREAKERS_MAX = 4;
const MENU_ITEMS_MAX = 5;
const MENU_TITLE_MAX = 30;

// --- Identity ------------------------------------------------------------

/**
 * The account's profile. On graph.facebook.com (Unified Login) `user_id` is
 * not a field because the account's own id already is the professional id,
 * so it is copied across and callers see one shape in both modes.
 */
export async function getUserInfo(accessToken: string, igUserId?: string): Promise<InstagramUser> {
  const unified = isUnifiedLogin();
  const fields = unified
    ? "id,username,name,profile_picture_url,followers_count"
    : "id,user_id,username,name,profile_picture_url,followers_count";
  const user = await graphRequest<InstagramUser>(
    graphUrl(accountNode(igUserId), { fields, access_token: accessToken })
  );
  return unified ? { ...user, user_id: user.id } : user;
}

/** Unified Login: the ids of every Instagram account one login shared with this app. */
export async function getAssignedInstagramAccounts(accessToken: string): Promise<string[]> {
  const url = graphUrl("me/assigned_instagram_accounts", { access_token: accessToken }, "facebook");
  const { data } = await graphRequest<{ data?: Array<{ id: string | number }> }>(url);
  return (data ?? []).map((account) => String(account.id));
}

/** Meta's view of a token: its app, scopes and expiry. */
export async function debugToken(inputToken: string, accessToken: string) {
  return graphRequest(graphUrl("debug_token", { input_token: inputToken, access_token: accessToken }, "facebook"));
}

// --- Tokens --------------------------------------------------------------

interface TokenGrant {
  access_token: string;
  expires_in?: number;
}

async function grantToken(path: string, query: Record<string, string>) {
  const grant = await graphRequest<TokenGrant>(graphUrl(path, query));
  return { accessToken: grant.access_token, expiresIn: grant.expires_in ?? LONG_LIVED_TOKEN_SECONDS };
}

/** Trade a short-lived login token for a long-lived one. */
export function getLongLivedToken(shortLivedToken: string): Promise<{ accessToken: string; expiresIn: number }> {
  return grantToken("access_token", {
    grant_type: "ig_exchange_token",
    client_secret: requireEnv("INSTAGRAM_APP_SECRET"),
    access_token: shortLivedToken,
  });
}

/** Extend a long-lived token before it lapses. */
export function refreshLongLivedToken(longLivedToken: string): Promise<{ accessToken: string; expiresIn: number }> {
  return grantToken("refresh_access_token", { grant_type: "ig_refresh_token", access_token: longLivedToken });
}

// --- Webhooks ------------------------------------------------------------

function subscribedApps(instagramAccountId: string, query: Record<string, string> = {}) {
  return graphUrl(`${instagramAccountId}/subscribed_apps`, query);
}

function postSubscribedFields(instagramAccountId: string, accessToken: string, fields: readonly string[]) {
  // Fields go in the query string: both hosts accept that, and it is the only
  // form the Unified Login docs show.
  return graphRequest<{ success: boolean }>(subscribedApps(instagramAccountId, { subscribed_fields: fields.join(",") }), {
    method: "POST",
    bearer: accessToken,
  });
}

/** What Instagram says it will send us for this account right now. A read: it changes nothing. */
export async function getSubscribedFields(instagramAccountId: string, accessToken: string): Promise<string[]> {
  const { data } = await graphRequest<{ data?: Array<{ subscribed_fields?: string[] }> }>(
    subscribedApps(instagramAccountId),
    { bearer: accessToken }
  );
  return [...new Set((data ?? []).flatMap((app) => app.subscribed_fields ?? []))];
}

/**
 * Subscribe the account to every field we use. If Meta refuses the set, add
 * fields one at a time and keep each one it accepts, so one disallowed field
 * costs only itself. An expired token stops at once (every retry would fail
 * the same way), and if comments or messages can't be had, Meta's own error
 * for those two is what the caller gets.
 */
export async function subscribeInstagramAccountToWebhooks(
  instagramAccountId: string,
  accessToken: string
): Promise<{ success: boolean; fields: string[]; refused: string[] }> {
  try {
    const result = await postSubscribedFields(instagramAccountId, accessToken, WEBHOOK_FIELDS);
    return { ...result, fields: [...WEBHOOK_FIELDS], refused: [] };
  } catch (error) {
    if (error instanceof TokenExpiredError) throw error;
  }

  const fields: string[] = [];
  const refused: string[] = [];
  for (const field of WEBHOOK_FIELDS) {
    try {
      await postSubscribedFields(instagramAccountId, accessToken, [...fields, field]);
      fields.push(field);
    } catch {
      refused.push(field);
    }
  }
  if (!ESSENTIAL_FIELDS.every((field) => fields.includes(field))) {
    await postSubscribedFields(instagramAccountId, accessToken, ESSENTIAL_FIELDS);
  }
  return { success: true, fields, refused };
}

// --- Chat profile --------------------------------------------------------

function messengerProfile(igUserId: string, query: Record<string, string> = {}) {
  return graphUrl(`${igUserId}/messenger_profile`, query);
}

function writeProfile(accessToken: string, igUserId: string, method: "POST" | "DELETE", body: object) {
  return graphRequest<{ success: boolean }>(messengerProfile(igUserId), {
    method,
    bearer: accessToken,
    body: { platform: "instagram", ...body },
  });
}

/** Ice breakers: up to 4 questions offered when someone opens a new chat. */
export function setIceBreakers(accessToken: string, igUserId: string, items: IceBreakerQuestion[]) {
  return writeProfile(accessToken, igUserId, "POST", {
    ice_breakers: [{ call_to_actions: items.slice(0, ICE_BREAKERS_MAX) }],
  });
}

export function deleteIceBreakers(accessToken: string, igUserId: string) {
  return writeProfile(accessToken, igUserId, "DELETE", { fields: ["ice_breakers"] });
}

/** The ice breakers Instagram shows now, read back from the API (it answers in either of two shapes). */
export async function getIceBreakers(accessToken: string, igUserId: string): Promise<IceBreakerQuestion[]> {
  const { data } = await graphRequest<{
    data?: { call_to_actions?: IceBreakerQuestion[]; ice_breakers?: { call_to_actions?: IceBreakerQuestion[] }[] }[];
  }>(messengerProfile(igUserId, { fields: "ice_breakers", platform: "instagram" }), { bearer: accessToken });
  const profile = data?.[0];
  return profile?.call_to_actions ?? profile?.ice_breakers?.[0]?.call_to_actions ?? [];
}

/** The menu in the chat composer. Meta suggests at most 5 items. */
export function setPersistentMenu(accessToken: string, igUserId: string, items: MenuItem[]) {
  return writeProfile(accessToken, igUserId, "POST", {
    persistent_menu: [
      {
        locale: "default",
        call_to_actions: items.slice(0, MENU_ITEMS_MAX).map((item) => ({ ...item, title: item.title.slice(0, MENU_TITLE_MAX) })),
      },
    ],
  });
}

export function deletePersistentMenu(accessToken: string, igUserId: string) {
  return writeProfile(accessToken, igUserId, "DELETE", { fields: ["persistent_menu"] });
}
