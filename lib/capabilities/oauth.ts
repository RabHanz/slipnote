import { createHash, randomBytes } from "node:crypto";
import { prisma } from "@/lib/db/client";
import { getBaseUrl } from "@/lib/env";
import { SCOPES } from "./core";
import { cleanScopes, hashSecret, mintKey } from "./keys";

/**
 * OAuth 2.1 for MCP clients (the MCP authorization spec): protected-resource
 * and authorization-server metadata, dynamic client registration, and the
 * authorization-code grant with PKCE (S256 only). The access token is an
 * ApiKey of kind "oauth": it shows in Settings → Agents and is revoked there.
 */
export const CODE_TTL_MS = 10 * 60 * 1000;
// shortcut: no refresh tokens; the token lasts 90 days and the client signs in again. Add refresh_token when a client needs silent renewal.
export const TOKEN_TTL_MS = 90 * 86_400_000;

export function protectedResourceMetadata() {
  const base = getBaseUrl();
  return {
    resource: `${base}/mcp`,
    authorization_servers: [base],
    scopes_supported: [...SCOPES],
    bearer_methods_supported: ["header"],
    resource_name: "Slipnote",
    resource_documentation: `${base}/docs/agents`,
  };
}

export function authorizationServerMetadata() {
  const base = getBaseUrl();
  return {
    issuer: base,
    authorization_endpoint: `${base}/oauth/authorize`,
    token_endpoint: `${base}/api/oauth/token`,
    registration_endpoint: `${base}/api/oauth/register`,
    response_types_supported: ["code"],
    grant_types_supported: ["authorization_code"],
    code_challenge_methods_supported: ["S256"],
    token_endpoint_auth_methods_supported: ["none"],
    scopes_supported: [...SCOPES],
  };
}

/** https anywhere, or http only back to this machine (CLI and desktop clients listen on localhost). */
export function allowedRedirect(uri: string): boolean {
  try {
    const url = new URL(uri);
    if (url.protocol === "https:") return true;
    return url.protocol === "http:" && ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
  } catch {
    return false;
  }
}

export async function registerClient(body: { client_name?: unknown; redirect_uris?: unknown }) {
  const uris = Array.isArray(body.redirect_uris) ? body.redirect_uris.filter((u): u is string => typeof u === "string") : [];
  if (uris.length === 0 || uris.length > 10 || !uris.every(allowedRedirect)) {
    return { error: "invalid_redirect_uri", error_description: "Give https redirect URIs, or http on localhost." } as const;
  }
  const name = typeof body.client_name === "string" && body.client_name.trim() ? body.client_name.trim().slice(0, 60) : "MCP client";
  const client = await prisma.oAuthClient.create({ data: { name, redirectUris: uris } });
  return {
    client_id: client.id,
    client_name: client.name,
    redirect_uris: client.redirectUris,
    token_endpoint_auth_method: "none",
    grant_types: ["authorization_code"],
    response_types: ["code"],
  } as const;
}

export async function issueCode(args: {
  clientId: string;
  workspaceId: string;
  userId: string;
  scopes: string[];
  codeChallenge: string;
  redirectUri: string;
}) {
  const code = randomBytes(32).toString("base64url");
  await prisma.oAuthCode.create({
    data: {
      codeHash: hashSecret(code),
      clientId: args.clientId,
      workspaceId: args.workspaceId,
      userId: args.userId,
      scopes: cleanScopes(args.scopes),
      codeChallenge: args.codeChallenge,
      redirectUri: args.redirectUri,
      expiresAt: new Date(Date.now() + CODE_TTL_MS),
    },
  });
  return code;
}

export function pkceChallenge(verifier: string) {
  return createHash("sha256").update(verifier).digest("base64url");
}

type TokenError = { error: string; error_description: string };

export async function exchangeCode(form: URLSearchParams): Promise<TokenError | Record<string, unknown>> {
  if (form.get("grant_type") !== "authorization_code") return { error: "unsupported_grant_type", error_description: "Use authorization_code." };
  const code = form.get("code") ?? "";
  const verifier = form.get("code_verifier") ?? "";
  const row = await prisma.oAuthCode.findUnique({ where: { codeHash: hashSecret(code) } });
  const bad = { error: "invalid_grant", error_description: "The code is unknown, used, expired, or does not match." };
  if (!row || row.usedAt || row.expiresAt < new Date()) return bad;
  if (row.clientId !== form.get("client_id") || row.redirectUri !== form.get("redirect_uri")) return bad;
  if (!verifier || pkceChallenge(verifier) !== row.codeChallenge) return bad;
  // Single use, claimed atomically.
  const claimed = await prisma.oAuthCode.updateMany({ where: { id: row.id, usedAt: null }, data: { usedAt: new Date() } });
  if (claimed.count === 0) return bad;
  const client = await prisma.oAuthClient.findUnique({ where: { id: row.clientId } });
  const { secret } = await mintKey({
    workspaceId: row.workspaceId,
    userId: row.userId,
    name: client?.name ?? "MCP client",
    client: client?.name ?? null,
    kind: "oauth",
    scopes: row.scopes,
    expiresAt: new Date(Date.now() + TOKEN_TTL_MS),
  });
  return { access_token: secret, token_type: "Bearer", expires_in: Math.floor(TOKEN_TTL_MS / 1000), scope: row.scopes.join(" ") };
}
