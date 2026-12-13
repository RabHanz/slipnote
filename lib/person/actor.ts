/**
 * Who acted, in the shape of SDTS V5 chapter 29.4, so every row Slipnote
 * writes about a person can be read back as "X did this, through Y, on Z's
 * behalf" and exported to Keptsight without reshaping.
 *
 * The chain is set here by the server from what it knows (the webhook, the
 * signed-in session, the API key), never from a request body.
 */
export type HopKind = "person" | "operator" | "agent_delegate" | "agent_own" | "tool" | "system" | "external";
export type Verified = "signature" | "token" | "platform" | "claimed" | "none";

export type ActorHop = { kind: HopKind; ref: string; displayName: string | null; via: string | null; verified: Verified };
export type ActorChain = ActorHop[];
export type Principal = { kind: "person" | "operator" | "organisation"; ref: string } | null;
export type Producer = { provider: string; model: string | null; promptVersion: string } | null;

/** The person themselves, as Instagram told us (a webhook Meta signed). */
export function personChain(accountRowId: string, igsid: string, username?: string | null): ActorChain {
  return [{ kind: "person", ref: `igsid:${accountRowId}:${igsid}`, displayName: username ? `@${username}` : null, via: "instagram", verified: "platform" }];
}

/** Our model, writing for the account. The account is the principal it acted for. */
export function modelChain(accountRowId: string): ActorChain {
  return [{ kind: "agent_own", ref: "slipnote:dm-answer", displayName: "Slipnote smart answers", via: `account:${accountRowId}`, verified: "token" }];
}

/** The account a model or a campaign acted for. */
export function accountPrincipal(accountRowId: string): Principal {
  return { kind: "organisation", ref: `account:${accountRowId}` };
}

/** The owner or a member, signed in (session) or through an agent key (the agent is then the current actor). */
export function ownerChain(actor: { kind: "person" } | { kind: "agent"; keyId: string; agent: string; client: string }, userId: string, role?: string): ActorChain {
  const owner: ActorHop = { kind: "operator", ref: `user:${userId}`, displayName: role ?? null, via: "slipnote", verified: actor.kind === "person" ? "token" : "claimed" };
  if (actor.kind === "person") return [owner];
  return [{ kind: "agent_delegate", ref: `key:${actor.keyId}`, displayName: actor.agent, via: actor.client, verified: "token" }, owner];
}

/** Rows the harness writes with no model and no person (a backfill, a projection). */
export const SYSTEM_CHAIN: ActorChain = [{ kind: "system", ref: "slipnote:worker", displayName: null, via: null, verified: "none" }];

/** The words the current actor's own hand produced: the owner signed in, or the person on Instagram. */
export function isOwnerHand(chain: ActorChain): boolean {
  return chain[0]?.kind === "operator" && chain[0].verified === "token";
}

export const PROMPT_VERSION = "dm-answer@2026-12-13";
