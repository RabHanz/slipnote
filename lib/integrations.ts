/**
 * Pushes a captured lead to the workspace's own tools: HubSpot (private app
 * token), Google Sheets (service account), and Meta's Conversions API (the
 * account's dataset). Each is best effort: a broken integration never blocks
 * the DM. Secrets are stored encrypted and decrypted here only.
 * API snapshot: VentureOS docs/research/openreply-integrations-apis-2026-11-28.md.
 */
import { createSign } from "node:crypto";
import { prisma } from "@/lib/db/client";
import { decryptToken } from "@/lib/meta/oauth";
import { workspaceHas } from "@/lib/entitlements";

export type LeadPush = {
  workspaceId: string;
  instagramAccountRowId: string;
  instagramUserId: string; // the business account's Instagram id
  igsid: string;
  username: string | null;
  kind: string;
  value: string;
  campaignName: string;
};

const log = (what: string, error: unknown) =>
  console.log(`[integrations] ${what} failed:`, error instanceof Error ? error.message : error);

export async function pushToHubspot(token: string, lead: LeadPush): Promise<void> {
  const properties: Record<string, string> = {
    firstname: lead.username ? `@${lead.username}` : "Instagram contact",
    ...(lead.kind === "email" ? { email: lead.value } : {}),
    ...(lead.kind === "phone" ? { phone: lead.value } : {}),
  };
  const res = await fetch("https://api.hubapi.com/crm/v3/objects/contacts", {
    method: "POST",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: JSON.stringify({ properties, associations: [] }),
    signal: AbortSignal.timeout(8000),
  });
  // 409: the email is already a HubSpot contact, which is the outcome we wanted.
  if (!res.ok && res.status !== 409) throw new Error(`HubSpot ${res.status}`);
}

/** A Google access token from a service account key (RS256 JWT, server-to-server OAuth). */
export async function googleAccessToken(serviceAccountJson: string): Promise<string> {
  const key = JSON.parse(serviceAccountJson) as { client_email: string; private_key: string };
  const now = Math.floor(Date.now() / 1000);
  const b64 = (o: object) => Buffer.from(JSON.stringify(o)).toString("base64url");
  const unsigned = `${b64({ alg: "RS256", typ: "JWT" })}.${b64({
    iss: key.client_email,
    scope: "https://www.googleapis.com/auth/spreadsheets",
    aud: "https://oauth2.googleapis.com/token",
    iat: now,
    exp: now + 3600,
  })}`;
  const signature = createSign("RSA-SHA256").update(unsigned).sign(key.private_key).toString("base64url");
  const res = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer",
      assertion: `${unsigned}.${signature}`,
    }),
    signal: AbortSignal.timeout(8000),
  });
  const json = (await res.json()) as { access_token?: string };
  if (!json.access_token) throw new Error(`Google token ${res.status}`);
  return json.access_token;
}

export async function appendToSheet(serviceAccountJson: string, spreadsheetId: string, row: string[]): Promise<void> {
  const token = await googleAccessToken(serviceAccountJson);
  const res = await fetch(
    `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(spreadsheetId)}/values/A1:append?valueInputOption=RAW&insertDataOption=INSERT_ROWS`,
    {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify({ values: [row] }),
      signal: AbortSignal.timeout(8000),
    }
  );
  if (!res.ok) throw new Error(`Sheets ${res.status}`);
}

/** Meta Conversions API for business messaging (action_source business_messaging, channel instagram). */
export async function sendCapiEvent(
  datasetId: string,
  token: string,
  event: { name: "LeadSubmitted" | "Purchase"; instagramUserId: string; igsid: string; value?: number; currency?: string }
): Promise<void> {
  const version = process.env.META_GRAPH_API_VERSION || "v25.0";
  const res = await fetch(`https://graph.facebook.com/${version}/${encodeURIComponent(datasetId)}/events`, {
    method: "POST",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      data: [
        {
          event_name: event.name,
          event_time: Math.floor(Date.now() / 1000),
          action_source: "business_messaging",
          messaging_channel: "instagram",
          user_data: { instagram_business_account_id: event.instagramUserId, ig_sid: event.igsid },
          ...(event.value !== undefined ? { custom_data: { value: event.value, currency: event.currency ?? "USD" } } : {}),
        },
      ],
    }),
    signal: AbortSignal.timeout(8000),
  });
  if (!res.ok) throw new Error(`Conversions API ${res.status}`);
}

/** Every integration the workspace and account have set up, for one captured lead. */
export async function pushLead(lead: LeadPush): Promise<void> {
  if (!(await workspaceHas(lead.workspaceId, "integrations"))) return;
  const [ws, account] = await Promise.all([
    prisma.workspace.findUnique({
      where: { id: lead.workspaceId },
      select: { hubspotToken: true, sheetsServiceAccount: true, sheetsSpreadsheetId: true },
    }),
    prisma.instagramAccount.findUnique({
      where: { id: lead.instagramAccountRowId },
      select: { capiDatasetId: true, capiAccessToken: true },
    }),
  ]);
  if (ws?.hubspotToken && lead.kind !== "answer") {
    await pushToHubspot(decryptToken(ws.hubspotToken), lead).catch((e) => log("HubSpot", e));
  }
  if (ws?.sheetsServiceAccount && ws.sheetsSpreadsheetId) {
    await appendToSheet(decryptToken(ws.sheetsServiceAccount), ws.sheetsSpreadsheetId, [
      new Date().toISOString(),
      lead.campaignName,
      lead.username ? `@${lead.username}` : "",
      lead.igsid,
      lead.kind,
      lead.value,
    ]).catch((e) => log("Google Sheets", e));
  }
  if (account?.capiDatasetId && account.capiAccessToken) {
    await sendCapiEvent(account.capiDatasetId, decryptToken(account.capiAccessToken), {
      name: "LeadSubmitted",
      instagramUserId: lead.instagramUserId,
      igsid: lead.igsid,
    }).catch((e) => log("Conversions API", e));
  }
}
