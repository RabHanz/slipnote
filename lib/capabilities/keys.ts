import { createHash, randomBytes } from "node:crypto";
import { prisma } from "@/lib/db/client";
import { CapabilityError, SCOPES, type CapabilityContext, type Scope } from "./core";

/** Keys look like sk_slip_<40 chars>. Only the SHA-256 is stored; the secret is shown once. */
export const KEY_PREFIX = "sk_slip_";

export function hashSecret(secret: string) {
  return createHash("sha256").update(secret, "utf8").digest("hex");
}

export function cleanScopes(scopes: readonly string[]): Scope[] {
  return SCOPES.filter((s) => scopes.includes(s));
}

export async function mintKey(args: {
  workspaceId: string;
  userId: string;
  name: string;
  scopes: readonly string[];
  kind?: "key" | "oauth";
  client?: string | null;
  expiresAt?: Date | null;
}) {
  const secret = `${KEY_PREFIX}${randomBytes(30).toString("base64url")}`;
  const row = await prisma.apiKey.create({
    data: {
      workspaceId: args.workspaceId,
      createdByUserId: args.userId,
      name: args.name,
      kind: args.kind ?? "key",
      client: args.client ?? null,
      prefix: secret.slice(0, KEY_PREFIX.length + 6),
      hash: hashSecret(secret),
      scopes: cleanScopes(args.scopes),
      expiresAt: args.expiresAt ?? null,
    },
  });
  return { secret, key: row };
}

export function bearerOf(header: string | null): string | null {
  const m = header?.match(/^Bearer\s+(\S+)\s*$/i);
  return m ? m[1] : null;
}

/**
 * A bearer key to a capability context. The key acts with its creator's
 * current role, so removing that person from the workspace disables the key.
 * `client` comes from the caller (MCP clientInfo, or the X-Slipnote-Client header).
 */
export async function contextFromKey(secret: string, client?: string | null): Promise<CapabilityContext> {
  const key = await prisma.apiKey.findUnique({ where: { hash: hashSecret(secret) } });
  if (!key || key.revokedAt || (key.expiresAt && key.expiresAt < new Date())) {
    throw new CapabilityError("unauthorized", "This API key is unknown, revoked or expired.");
  }
  const membership = await prisma.workspaceMember.findUnique({
    where: { workspaceId_userId: { workspaceId: key.workspaceId, userId: key.createdByUserId } },
    include: { workspace: true },
  });
  if (!membership) throw new CapabilityError("unauthorized", "The person who made this key is no longer in the workspace.");
  // Touch at most once a minute: a busy agent should not write a row per call.
  if (!key.lastUsedAt || Date.now() - key.lastUsedAt.getTime() > 60_000) {
    await prisma.apiKey.update({ where: { id: key.id }, data: { lastUsedAt: new Date() } }).catch(() => {});
  }
  return {
    userId: key.createdByUserId,
    workspaceId: key.workspaceId,
    workspace: membership.workspace,
    role: membership.role,
    actor: {
      kind: "agent",
      keyId: key.id,
      agent: key.name,
      client: (client?.trim() || key.client || "the API").slice(0, 60),
      scopes: cleanScopes(key.scopes),
    },
  };
}
