import { z } from "zod";
import { Prisma } from "@/app/generated/prisma/client";
import { prisma } from "@/lib/db/client";
import { getWorkspaceInstagramAccount } from "@/lib/instagram-accounts";
import { accountBrain } from "@/lib/knowledge/brain";
import { draftSetup } from "@/lib/knowledge/setup";
import { fetchSkill, parseSkill, skillHash, toSkillMd } from "@/lib/knowledge/skills";
import { refreshSource, SOURCE_KINDS } from "@/lib/knowledge/sources";
import { storeMedia } from "@/lib/media-store";
import { encryptToken } from "@/lib/meta/oauth";
import { assertPublicUrl } from "@/lib/net/public-url";
import { ownerChain } from "@/lib/person/actor";
import { assemble, loadRecord } from "@/lib/person/context";
import { decideDm, type EscalationStyle } from "@/lib/smart/dm-answer";
import { callables, checkArgs, execute, listMcpTools, urlTemplateProblem, toolEventData, type ToolResult } from "@/lib/tools/run";
import { recordEvent } from "@/lib/spine/record";
import { publishEvent } from "@/lib/webhooks";
import { CapabilityError, DESTRUCTIVE, READ, SEND, UPDATE, WRITE, defineCapability, json, type CapabilityContext } from "../core";

/**
 * What an account knows, the procedures it follows and the tools it may use:
 * one layer for the app, /api/v1, /mcp and the CLI. Agents can list, add, test
 * and remove all of it. What an agent adds that could change what a stranger
 * hears waits for the owner: a skill starts pending, a tool starts off.
 */

const accountId = z.string().min(1).describe("Instagram account id from list_accounts");

async function ownAccount(ctx: CapabilityContext, id: string) {
  const account = await getWorkspaceInstagramAccount(ctx.workspaceId, id);
  if (!account || account.id !== id) throw new CapabilityError("not_found", "No account with that id in this workspace.");
  return prisma.instagramAccount.findUniqueOrThrow({ where: { id }, select: { id: true, username: true, name: true, workspaceId: true, brandVoice: true, escalationReply: true } });
}

const isAgent = (ctx: CapabilityContext) => ctx.actor.kind === "agent";
const chainOf = (ctx: CapabilityContext) => ownerChain(ctx.actor, ctx.userId);

async function safeUrl(url: string) {
  try {
    await assertPublicUrl(url);
  } catch (error) {
    throw new CapabilityError("invalid_input", error instanceof Error ? error.message : "That URL cannot be used");
  }
}

const sourceView = (s: Prisma.KnowledgeSourceGetPayload<object>) => ({
  id: s.id,
  kind: s.kind,
  title: s.title,
  url: s.url,
  refresh: s.refresh,
  every_hours: s.everyHours,
  enabled: s.enabled,
  status: s.status,
  last_error: s.lastError,
  version: s.version,
  content_hash: s.contentHash,
  chunks: s.chunkCount,
  checked_at: s.checkedAt,
  changed_at: s.changedAt,
  added_by: s.addedBy,
});

const skillView = (s: Prisma.AccountSkillGetPayload<object>) => ({
  id: s.id,
  name: s.name,
  description: s.description,
  status: s.status,
  version: s.version,
  content_hash: s.contentHash,
  source_url: s.sourceUrl,
  auto_accept: s.autoAccept,
  files: (Array.isArray(s.files) ? (s.files as { name: string }[]) : []).map((f) => f.name),
  pending: s.pending ? { description: (s.pending as { description?: string }).description, fetched_at: (s.pending as { fetchedAt?: string }).fetchedAt } : null,
  skill_md: toSkillMd(s.name, s.description, s.body),
  last_error: s.lastError,
  checked_at: s.checkedAt,
  added_by: s.addedBy,
});

/** Never the credential: only that there is one, and where it goes. */
const toolView = (t: Prisma.AccountToolGetPayload<object>) => ({
  id: t.id,
  name: t.name,
  description: t.description,
  kind: t.kind,
  method: t.method,
  url: t.url,
  input_schema: t.inputSchema,
  allowed_tools: t.allowedTools,
  effect: t.effect,
  risk_class: t.kind === "mcp" ? "per tool" : t.effect === "read" ? "R0" : "R3",
  enabled: t.enabled,
  has_credential: Boolean(t.credential),
  credential_header: t.credential ? t.credentialHeader : null,
  added_by: t.addedBy,
});

const propSchema = z.object({ type: z.enum(["string", "number", "integer", "boolean"]).default("string"), description: z.string().max(300).optional(), enum: z.array(z.union([z.string(), z.number()])).max(30).optional() });
const inputSchemaShape = z
  .object({ type: z.literal("object").default("object"), properties: z.record(z.string().regex(/^[a-z_][a-z0-9_]*$/i, "Argument names are letters, digits and _"), propSchema).default({}), required: z.array(z.string()).default([]) })
  .default({ type: "object", properties: {}, required: [] });

export const knowledgeCapabilities = [
  // ---------------------------------------------------------------- sources
  defineCapability({
    name: "knowledge.list",
    tool: "list_knowledge",
    area: "Knowledge",
    title: "What an account knows",
    description: "The account's knowledge sources (docs URLs and sitemaps, repository files, uploaded files, its own posts), each with its refresh policy, status, version, content hash and passage count. Answers rank passages across all of them.",
    scope: "read",
    rest: { method: "GET", path: "/accounts/{id}/knowledge" },
    input: z.object({ id: accountId }),
    annotations: READ,
    handler: async (ctx, input) => {
      await ownAccount(ctx, input.id);
      const rows = await prisma.knowledgeSource.findMany({ where: { instagramAccountId: input.id, workspaceId: ctx.workspaceId }, orderBy: { createdAt: "asc" } });
      return json({ success: true, data: rows.map(sourceView) });
    },
  }),
  defineCapability({
    name: "knowledge.add",
    tool: "add_knowledge",
    area: "Knowledge",
    title: "Give an account something to know",
    description:
      "Add a knowledge source and read it now. kind 'url': an llms.txt, a docs page or a sitemap.xml; 'git': a file in a repository (a github.com blob link is read raw); 'file': an upload (md, txt, csv, json or pdf; agents send filename and content_base64); 'posts': the account's own recent posts. refresh 'change' looks hourly and re-reads only when the content changed (ETag, Last-Modified or hash); 'schedule' re-reads every every_hours; 'manual' only on refresh_knowledge.",
    scope: "write",
    rest: { method: "POST", path: "/accounts/{id}/knowledge" },
    input: z.object({
      id: accountId,
      kind: z.enum(SOURCE_KINDS),
      title: z.string().trim().min(1).max(120).optional(),
      url: z.string().url().startsWith("https://").max(2000).optional(),
      file: z.any().optional().describe("Multipart upload from the app"),
      filename: z.string().min(1).max(200).optional(),
      content_base64: z.string().max(14_000_000).optional(),
      refresh: z.enum(["change", "schedule", "manual"]).optional(),
      every_hours: z.coerce.number().int().min(1).max(24 * 30).optional(),
    }),
    annotations: WRITE,
    handler: async (ctx, input) => {
      const account = await ownAccount(ctx, input.id);
      let url: string | null = null;
      let mediaToken: string | null = null;
      let title = input.title;
      if (input.kind === "url" || input.kind === "git") {
        if (!input.url) throw new CapabilityError("invalid_input", "A url or git source needs url.");
        await safeUrl(input.url);
        url = input.url;
      } else if (input.kind === "file") {
        const file = input.file;
        const upload =
          file instanceof File
            ? { name: file.name, bytes: Buffer.from(await file.arrayBuffer()) }
            : input.filename && input.content_base64
              ? { name: input.filename, bytes: Buffer.from(input.content_base64, "base64") }
              : null;
        if (!upload) throw new CapabilityError("invalid_input", "A file source needs a file, or filename and content_base64.");
        const stored = await storeMedia(ctx.workspaceId, upload.name, upload.bytes, { knowledge: true });
        if (!stored.ok) throw new CapabilityError("invalid_input", stored.error);
        mediaToken = stored.token;
        url = stored.attachment.url;
        title ??= upload.name;
      } else if (await prisma.knowledgeSource.findFirst({ where: { instagramAccountId: account.id, kind: "posts" } })) {
        throw new CapabilityError("conflict", "The account's posts are already a source.");
      }
      const row = await prisma.knowledgeSource.create({
        data: {
          workspaceId: ctx.workspaceId,
          instagramAccountId: account.id,
          kind: input.kind,
          title: title ?? (input.kind === "posts" ? "Your recent posts" : (url ?? input.kind)),
          url,
          mediaToken,
          refresh: input.kind === "file" ? "manual" : (input.refresh ?? (input.kind === "posts" ? "schedule" : "change")),
          everyHours: input.every_hours ?? (input.kind === "posts" ? 1 : 24),
          addedBy: chainOf(ctx) as Prisma.InputJsonValue,
        },
      });
      const refreshed = await refreshSource(row.id);
      const saved = await prisma.knowledgeSource.findUniqueOrThrow({ where: { id: row.id } });
      return json({ success: true, data: { ...sourceView(saved), read: refreshed } }, { status: 201 });
    },
  }),
  defineCapability({
    name: "knowledge.refresh",
    tool: "refresh_knowledge",
    area: "Knowledge",
    title: "Read a knowledge source again now",
    description: "Read a source now. When its content changed, its passages are replaced and its version goes up; unchanged content changes nothing.",
    scope: "write",
    rest: { method: "POST", path: "/knowledge/{id}/refresh" },
    input: z.object({ id: z.string().min(1) }),
    annotations: UPDATE,
    handler: async (ctx, input) => {
      const row = await prisma.knowledgeSource.findFirst({ where: { id: input.id, workspaceId: ctx.workspaceId } });
      if (!row) throw new CapabilityError("not_found", "No knowledge source with that id.");
      return json({ success: true, data: await refreshSource(row.id) });
    },
  }),
  defineCapability({
    name: "knowledge.remove",
    tool: "remove_knowledge",
    area: "Knowledge",
    title: "Remove a knowledge source",
    description: "The account stops knowing what this source said. Its passages go with it.",
    scope: "write",
    rest: { method: "DELETE", path: "/knowledge/{id}" },
    input: z.object({ id: z.string().min(1) }),
    annotations: DESTRUCTIVE,
    hold: true,
    handler: async (ctx, input) => {
      const done = await prisma.knowledgeSource.deleteMany({ where: { id: input.id, workspaceId: ctx.workspaceId } });
      if (done.count === 0) throw new CapabilityError("not_found", "No knowledge source with that id.");
      return json({ success: true, data: { id: input.id, removed: true } });
    },
  }),

  // ----------------------------------------------------------------- skills
  defineCapability({
    name: "skills.list",
    tool: "list_skills",
    area: "Knowledge",
    title: "The procedures an account follows",
    description: "The account's skills in SKILL.md form (name, when to use it, instructions, files), with status, version and any newer version waiting at its source.",
    scope: "read",
    rest: { method: "GET", path: "/accounts/{id}/skills" },
    input: z.object({ id: accountId }),
    annotations: READ,
    handler: async (ctx, input) => {
      await ownAccount(ctx, input.id);
      const rows = await prisma.accountSkill.findMany({ where: { instagramAccountId: input.id, workspaceId: ctx.workspaceId }, orderBy: { name: "asc" } });
      return json({ success: true, data: rows.map(skillView) });
    },
  }),
  defineCapability({
    name: "skills.add",
    tool: "add_skill",
    area: "Knowledge",
    title: "Teach an account a procedure",
    description:
      "Add a skill in the SKILL.md format (front matter with name and description, then instructions), as content or from a url that is read again hourly. Its instructions load into a reply only when its description matches the message. Added by the owner it is live; added by an agent it waits for the owner (accept_skill). auto_accept lets a newer version at the url go live by itself.",
    scope: "write",
    rest: { method: "POST", path: "/accounts/{id}/skills" },
    input: z.object({ id: accountId, content: z.string().max(60_000).optional(), url: z.string().url().startsWith("https://").max(2000).optional(), auto_accept: z.boolean().optional() }),
    annotations: WRITE,
    handler: async (ctx, input) => {
      const account = await ownAccount(ctx, input.id);
      if (!input.content === !input.url) throw new CapabilityError("invalid_input", "Send either content (the SKILL.md text) or url.");
      let skill;
      let etag: string | null = null;
      try {
        if (input.url) {
          await safeUrl(input.url);
          const read = await fetchSkill(input.url);
          if (read.unchanged) throw new Error("The URL returned nothing");
          skill = read.skill;
          etag = read.etag;
        } else skill = parseSkill(input.content!);
      } catch (error) {
        if (error instanceof CapabilityError) throw error;
        throw new CapabilityError("invalid_input", error instanceof Error ? error.message : "Not a skill");
      }
      const exists = await prisma.accountSkill.findUnique({ where: { instagramAccountId_name: { instagramAccountId: account.id, name: skill.name } } });
      if (exists) throw new CapabilityError("conflict", `This account already has a skill named "${skill.name}". Remove it first, or give the new one another name.`);
      const row = await prisma.accountSkill.create({
        data: {
          workspaceId: ctx.workspaceId,
          instagramAccountId: account.id,
          name: skill.name,
          description: skill.description,
          body: skill.body,
          files: skill.files,
          sourceUrl: input.url ?? null,
          etag,
          checkedAt: input.url ? new Date() : null,
          autoAccept: isAgent(ctx) ? false : Boolean(input.auto_accept),
          status: isAgent(ctx) ? "pending" : "live",
          contentHash: skillHash(skill),
          addedBy: chainOf(ctx) as Prisma.InputJsonValue,
        },
      });
      return json({ success: true, data: skillView(row) }, { status: 201 });
    },
  }),
  defineCapability({
    name: "skills.accept",
    tool: "accept_skill",
    area: "Knowledge",
    title: "Let a waiting skill go live",
    description: "The owner accepts a skill an agent added, or the newer version read from its url. Until then replies follow the version already live, or none.",
    scope: "write",
    rest: { method: "POST", path: "/skills/{id}/accept" },
    input: z.object({ id: z.string().min(1) }),
    annotations: UPDATE,
    humanOnly: "A skill shapes what strangers hear, so only the owner, signed in, lets one go live (SDTS V5 31.11: accepted by a person).",
    handler: async (ctx, input) => {
      const s = await prisma.accountSkill.findFirst({ where: { id: input.id, workspaceId: ctx.workspaceId } });
      if (!s) throw new CapabilityError("not_found", "No skill with that id.");
      const p = s.pending as { description: string; body: string; files: unknown; contentHash: string } | null;
      if (!p && s.status !== "pending") throw new CapabilityError("conflict", "Nothing is waiting on this skill.");
      const row = await prisma.accountSkill.update({
        where: { id: s.id },
        data: p
          ? { description: p.description, body: p.body, files: p.files as Prisma.InputJsonValue, contentHash: p.contentHash, version: s.version + 1, pending: Prisma.DbNull, status: "live" }
          : { status: "live" },
      });
      await publishEvent(ctx.workspaceId, "skill.changed", { skill_id: row.id, instagram_account_id: row.instagramAccountId, name: row.name, version: row.version, content_hash: row.contentHash, accepted_by: "owner" });
      return json({ success: true, data: skillView(row) });
    },
  }),
  defineCapability({
    name: "skills.remove",
    tool: "remove_skill",
    area: "Knowledge",
    title: "Remove a skill",
    description: "Replies stop following this procedure.",
    scope: "write",
    rest: { method: "DELETE", path: "/skills/{id}" },
    input: z.object({ id: z.string().min(1) }),
    annotations: DESTRUCTIVE,
    hold: true,
    handler: async (ctx, input) => {
      const done = await prisma.accountSkill.deleteMany({ where: { id: input.id, workspaceId: ctx.workspaceId } });
      if (done.count === 0) throw new CapabilityError("not_found", "No skill with that id.");
      return json({ success: true, data: { id: input.id, removed: true } });
    },
  }),

  // ------------------------------------------------------------------ tools
  defineCapability({
    name: "tools.list",
    tool: "list_tools",
    area: "Knowledge",
    title: "The tools an account's replies may ask for",
    description: "Each tool with what it does, its arguments, and whether it only reads (R0, runs) or changes or sends something (R3, held for the owner). Credentials are never shown.",
    scope: "read",
    rest: { method: "GET", path: "/accounts/{id}/tools" },
    input: z.object({ id: accountId }),
    annotations: READ,
    handler: async (ctx, input) => {
      await ownAccount(ctx, input.id);
      const rows = await prisma.accountTool.findMany({ where: { instagramAccountId: input.id, workspaceId: ctx.workspaceId }, orderBy: { name: "asc" } });
      return json({ success: true, data: rows.map(toolView) });
    },
  }),
  defineCapability({
    name: "tools.add",
    tool: "add_tool",
    area: "Knowledge",
    title: "Let an account's replies use a tool",
    description:
      "Add an HTTP tool (method, url with {argument} values in the path or query and {person.username}, {person.igsid} or {account.username} filled by Slipnote, never by the model; input_schema for the arguments) or a remote MCP server (url, and allowed_tools: the tool names it may use). effect 'read' runs during a reply; anything that changes or sends ('write', the default for every method but GET and for MCP tools not marked read-only) is never run from a DM: it is held for the owner. The credential is stored encrypted and only ever goes into the request header. Added by an agent, the tool starts off until the owner turns it on.",
    scope: "write",
    rest: { method: "POST", path: "/accounts/{id}/tools" },
    input: z.object({
      id: accountId,
      kind: z.enum(["http", "mcp"]),
      name: z.string().trim().regex(/^[a-z][a-z0-9_]{1,39}$/, "Tool names are lowercase letters, digits and _"),
      description: z.string().trim().min(5).max(400),
      method: z.enum(["GET", "POST", "PUT", "PATCH", "DELETE"]).default("GET"),
      url: z.string().url().max(2000),
      input_schema: inputSchemaShape,
      effect: z.enum(["read", "write"]).optional(),
      allowed_tools: z.array(z.string().min(1).max(80)).max(30).optional(),
      read_only_tools: z.array(z.string().min(1).max(80)).max(30).optional().describe("MCP tools you vouch only read, even if the server does not mark them so"),
      credential: z.string().max(4000).optional(),
      credential_header: z.string().regex(/^[A-Za-z0-9-]{1,60}$/).optional(),
      credential_prefix: z.string().max(40).optional(),
    }),
    annotations: WRITE,
    preview: async (_ctx, input) => ({ ...input, credential: input.credential ? "(set, hidden)" : undefined }),
    handler: async (ctx, input) => {
      const account = await ownAccount(ctx, input.id);
      const problem = input.kind === "http" ? urlTemplateProblem(input.url) : input.url.startsWith("https://") ? null : "Tools use an https:// URL";
      if (problem) throw new CapabilityError("invalid_input", problem);
      await safeUrl(input.url.replace(/\{[^}]+\}/g, "x"));
      if (await prisma.accountTool.findUnique({ where: { instagramAccountId_name: { instagramAccountId: account.id, name: input.name } } })) {
        throw new CapabilityError("conflict", `This account already has a tool named "${input.name}".`);
      }
      const credential = input.credential?.trim() ? encryptToken(input.credential.trim()) : null;
      let allowedTools: { name: string; effect: "read" | "write"; description?: string; inputSchema?: unknown }[] = [];
      if (input.kind === "mcp") {
        if (!input.allowed_tools?.length) throw new CapabilityError("invalid_input", "Name the MCP tools it may use in allowed_tools.");
        let offered;
        try {
          offered = await listMcpTools({ url: input.url, credential, credentialHeader: input.credential_header ?? "Authorization", credentialPrefix: input.credential_prefix ?? "Bearer " });
        } catch (error) {
          throw new CapabilityError("upstream_error", `The MCP server did not list its tools: ${error instanceof Error ? error.message : String(error)}`);
        }
        const missing = input.allowed_tools.filter((n) => !offered.some((o) => o.name === n));
        if (missing.length) throw new CapabilityError("invalid_input", `The server has no tool named ${missing.join(", ")}.`, { offered: offered.map((o) => o.name) });
        allowedTools = offered
          .filter((o) => input.allowed_tools!.includes(o.name))
          .map((o) => ({ ...o, effect: o.effect === "read" || input.read_only_tools?.includes(o.name) ? "read" : "write" }));
      }
      const row = await prisma.accountTool.create({
        data: {
          workspaceId: ctx.workspaceId,
          instagramAccountId: account.id,
          name: input.name,
          description: input.description,
          kind: input.kind,
          method: input.method,
          url: input.url,
          inputSchema: input.input_schema as Prisma.InputJsonValue,
          allowedTools: allowedTools as Prisma.InputJsonValue,
          effect: input.effect ?? (input.kind === "http" && input.method === "GET" ? "read" : "write"),
          credential,
          credentialHeader: input.credential_header ?? "Authorization",
          credentialPrefix: input.credential_prefix ?? "Bearer ",
          enabled: !isAgent(ctx),
          addedBy: chainOf(ctx) as Prisma.InputJsonValue,
        },
      });
      return json({ success: true, data: toolView(row) }, { status: 201 });
    },
  }),
  defineCapability({
    name: "tools.enable",
    tool: "enable_tool",
    area: "Knowledge",
    title: "Turn a tool on or off",
    description: "The owner turns a tool on (replies may ask for it) or off.",
    scope: "write",
    rest: { method: "POST", path: "/tools/{id}/enable" },
    input: z.object({ id: z.string().min(1), enabled: z.boolean().default(true) }),
    annotations: UPDATE,
    humanOnly: "A tool reaches outside Slipnote on strangers' messages, so only the owner, signed in, turns one on.",
    handler: async (ctx, input) => {
      const done = await prisma.accountTool.updateMany({ where: { id: input.id, workspaceId: ctx.workspaceId }, data: { enabled: input.enabled } });
      if (done.count === 0) throw new CapabilityError("not_found", "No tool with that id.");
      return json({ success: true, data: { id: input.id, enabled: input.enabled } });
    },
  }),
  defineCapability({
    name: "tools.remove",
    tool: "remove_tool",
    area: "Knowledge",
    title: "Remove a tool",
    description: "Replies can no longer ask for it; its stored credential is deleted with it.",
    scope: "write",
    rest: { method: "DELETE", path: "/tools/{id}" },
    input: z.object({ id: z.string().min(1) }),
    annotations: DESTRUCTIVE,
    hold: true,
    handler: async (ctx, input) => {
      const done = await prisma.accountTool.deleteMany({ where: { id: input.id, workspaceId: ctx.workspaceId } });
      if (done.count === 0) throw new CapabilityError("not_found", "No tool with that id.");
      return json({ success: true, data: { id: input.id, removed: true } });
    },
  }),
  defineCapability({
    name: "tools.call",
    tool: "call_tool",
    area: "Knowledge",
    title: "Run a tool a reply asked for",
    description: "Run a tool for a person, as the owner: how a held tool request from a DM runs once the owner confirms it. Recorded on the person's record.",
    scope: "send",
    rest: { method: "POST", path: "/tools/{tool_id}/call" },
    input: z.object({
      tool_id: z.string().min(1),
      mcp_tool: z.string().nullable().optional(),
      args: z.record(z.string(), z.union([z.string(), z.number(), z.boolean()])).default({}),
      person_igsid: z.string().nullable().optional(),
      person_username: z.string().nullable().optional(),
      person_id: z.string().nullable().optional(),
    }),
    annotations: SEND,
    sideEffect: true,
    humanOnly: "A tool that changes or sends something runs only when the owner, signed in, says so (SDTS V5 30.4.2: an assistant's yes is not the client's yes).",
    handler: async (ctx, input) => {
      const tool = await prisma.accountTool.findFirst({ where: { id: input.tool_id, workspaceId: ctx.workspaceId } });
      if (!tool) throw new CapabilityError("not_found", "No tool with that id.");
      const account = await prisma.instagramAccount.findUniqueOrThrow({ where: { id: tool.instagramAccountId }, select: { id: true, username: true } });
      const c = callables([{ ...tool, enabled: true }]).find((x) => (tool.kind === "mcp" ? x.mcpTool === input.mcp_tool : true));
      if (!c) throw new CapabilityError("invalid_input", "That MCP tool is not allowed on this server.");
      const checked = checkArgs(c.schema, input.args);
      if (!checked.ok) throw new CapabilityError("invalid_input", checked.reason);
      const started = Date.now();
      let result: ToolResult;
      try {
        const output = await execute(c, checked.args, { personUsername: input.person_username ?? null, personIgsid: input.person_igsid ?? null, accountUsername: account.username });
        result = { tool: c.name, toolId: tool.id, status: "ok", riskClass: c.effect === "read" ? "R0" : "R3", output: output.slice(0, 4000), reason: null, ms: Date.now() - started };
      } catch (error) {
        result = { tool: c.name, toolId: tool.id, status: "error", riskClass: c.effect === "read" ? "R0" : "R3", output: null, reason: error instanceof Error ? error.message.slice(0, 200) : "failed", ms: Date.now() - started };
      }
      await recordEvent({
        workspaceId: ctx.workspaceId,
        type: "tool.called",
        key: `toolcall:${tool.id}:${Date.now()}`,
        occurredAt: new Date(),
        actor: "owner",
        origin: "api",
        instagramAccountId: account.id,
        igsid: input.person_igsid ?? null,
        personId: input.person_id ?? null,
        standalone: true,
        data: toolEventData(result, chainOf(ctx), account.id, checked.args),
      });
      if (result.status !== "ok") throw new CapabilityError("upstream_error", result.reason ?? "The tool failed");
      return json({ success: true, data: { tool: c.name, output: result.output } });
    },
  }),

  // ------------------------------------------------------------- test, setup
  defineCapability({
    name: "answers.test",
    tool: "test_answer",
    area: "Knowledge",
    title: "Ask an account a question, as a dry run",
    description:
      "What the account would answer to a DM, using its voice, knowledge, skills and tools, without sending or recording anything. Tools that read run for real; a tool that writes is reported as would-be-held. Give igsid to answer as if that person wrote (their record is read, nothing is written). Returns the reply or the escalation, and what it stood on: passages with source and version, skills loaded, tool calls.",
    scope: "read",
    rest: { method: "POST", path: "/accounts/{id}/test-answer" },
    input: z.object({ id: accountId, question: z.string().trim().min(1).max(1500), igsid: z.string().max(80).optional() }),
    annotations: { ...READ, openWorldHint: true },
    handler: async (ctx, input) => {
      const account = await ownAccount(ctx, input.id);
      const record = input.igsid ? await loadRecord({ workspaceId: ctx.workspaceId, instagramAccountId: account.id, igsid: input.igsid }) : null;
      const brain = await accountBrain(account, input.question, { personId: record?.personId ?? null, igsid: input.igsid ?? null, username: record?.username ?? null, eventKey: null, dryRun: true });
      const decision = await decideDm({
        text: input.question,
        brand: account.name?.trim() || `@${account.username}`,
        brandVoice: account.brandVoice,
        recent: [],
        context: record ? assemble(record, input.question) : null,
        style: (["partial", "hold", "handoff"].includes(account.escalationReply) ? account.escalationReply : "partial") as EscalationStyle,
        ...brain,
      });
      return json({
        success: true,
        data: {
          dry_run: true,
          decision,
          skills_offered: brain.skills?.all.map((s) => s.name) ?? [],
          skills_loaded: brain.skills?.loaded.map((s) => s.name) ?? [],
          sources: [...(brain.knowledge?.sources?.entries() ?? [])].map(([id, s]) => ({ id, title: s.title, version: s.version })),
        },
      });
    },
  }),
  defineCapability({
    name: "accounts.setup",
    tool: "setup_account",
    area: "Knowledge",
    title: "Draft an account's setup in one step",
    description:
      "Reads the account's own recent posts and the DM replies its owner typed by hand, and drafts its voice (keeping every ruling already in it); checks each knowledge source (and any in sources) by reading it; proposes skills from its campaigns' own words and an escalation setting. Applies nothing: the owner applies what they want with update_account, add_knowledge and add_skill.",
    scope: "read",
    rest: { method: "POST", path: "/accounts/{id}/setup" },
    input: z.object({
      id: accountId,
      sources: z.array(z.object({ kind: z.enum(["url", "git"]), url: z.string().url().startsWith("https://").max(2000), title: z.string().max(120).optional() })).max(10).optional(),
    }),
    annotations: { ...READ, openWorldHint: true },
    handler: async (ctx, input) => {
      await ownAccount(ctx, input.id);
      for (const s of input.sources ?? []) await safeUrl(s.url);
      return json({ success: true, data: await draftSetup(ctx.workspaceId, input.id, input.sources ?? []) });
    },
  }),
];
