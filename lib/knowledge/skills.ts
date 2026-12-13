/**
 * Skills: procedures an account follows (SDTS V5 31.11, layer L5), in the open
 * SKILL.md format Claude's Agent Skills use: YAML front matter with `name` and
 * `description` (when to use it), then the instructions, plus optional files the
 * instructions refer to. The same file works here and in any agent.
 *
 * Progressive disclosure: every live skill's name and description sit in the
 * prompt; a skill's instructions load only when the harness matches its
 * description to the message (never the model's choice), within a budget.
 * A skill is text, never code: nothing in it runs. It can only shape a reply
 * the rules already allow, and it reaches no capability the reply does not hold.
 */
import { Prisma, type AccountSkill } from "@/app/generated/prisma/client";
import { prisma } from "@/lib/db/client";
import { notifyWorkspace } from "@/lib/notify";
import { fetchPublic } from "@/lib/net/public-url";
import { tokens } from "@/lib/smart/dm-answer";
import { publishEvent } from "@/lib/webhooks";
import { sha256 } from "./chunk";
import { rawGitUrl } from "./sources";

export type SkillFile = { name: string; content: string };
export type ParsedSkill = { name: string; description: string; body: string; files: SkillFile[] };

export const SKILL_BUDGET = 6000;
const MAX_FILES = 5;
const MAX_FILE_CHARS = 20_000;

/** "Handle Refunds!" → "handle-refunds": the format's name rule (lowercase, digits, hyphens, 64 at most). */
export function skillName(raw: string): string {
  return raw.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 64);
}

/** Pure: a SKILL.md into its parts. Throws with a plain reason when it is not one. */
export function parseSkill(md: string): ParsedSkill {
  const m = md.replace(/^\uFEFF/, "").match(/^---\s*\n([\s\S]*?)\n---\s*\n?([\s\S]*)$/);
  if (!m) throw new Error("A skill starts with front matter: ---, name: …, description: …, ---");
  const meta: Record<string, string> = {};
  const lines = m[1].split("\n");
  for (let i = 0; i < lines.length; i++) {
    const kv = lines[i].match(/^([A-Za-z_-]+):\s*(.*)$/);
    if (!kv) continue;
    let value = kv[2].trim();
    // Block scalars (> or |): the indented lines that follow.
    if (/^[>|][-+]?$/.test(value)) {
      const block: string[] = [];
      while (i + 1 < lines.length && /^\s+\S/.test(lines[i + 1])) block.push(lines[++i].trim());
      value = block.join(kv[2].trim().startsWith(">") ? " " : "\n");
    }
    meta[kv[1].toLowerCase()] = value.replace(/^["']|["']$/g, "");
  }
  const name = skillName(meta.name ?? "");
  const description = (meta.description ?? "").trim();
  if (!name) throw new Error("The skill needs a name");
  if (!description) throw new Error("The skill needs a description: when it should be used");
  if (description.length > 1024) throw new Error("The description is longer than 1,024 characters");
  const body = m[2].trim();
  if (!body) throw new Error("The skill has no instructions");
  if (body.length > 20_000) throw new Error("The instructions are longer than 20,000 characters");
  return { name, description, body, files: [] };
}

/** Pure: the files a skill's instructions link to by relative path ([text](reference.md)). */
export function linkedFiles(body: string): string[] {
  const out = new Set<string>();
  for (const m of body.matchAll(/\]\(([^)\s#]+\.(?:md|txt|csv|json))\)/gi)) {
    if (!/^[a-z]+:/i.test(m[1]) && !m[1].includes("..")) out.add(m[1]);
  }
  return [...out].slice(0, MAX_FILES);
}

export const skillHash = (s: ParsedSkill) => sha256(JSON.stringify([s.name, s.description, s.body, s.files]));

/** Read a SKILL.md and the files it links from a URL (a repository file is read raw). */
export async function fetchSkill(url: string, etag?: string | null): Promise<{ unchanged: true } | { unchanged: false; skill: ParsedSkill; etag: string | null }> {
  const raw = rawGitUrl(url);
  const res = await fetchPublic(raw, { headers: { "User-Agent": "Slipnote-skills/1", ...(etag ? { "If-None-Match": etag } : {}) }, signal: AbortSignal.timeout(15_000) });
  if (res.status === 304) return { unchanged: true };
  if (!res.ok) throw new Error(`The skill's URL answered ${res.status}`);
  const skill = parseSkill((await res.text()).slice(0, 60_000));
  for (const path of linkedFiles(skill.body)) {
    try {
      const r = await fetchPublic(new URL(path, raw).toString(), { signal: AbortSignal.timeout(10_000) });
      if (r.ok) skill.files.push({ name: path, content: (await r.text()).slice(0, MAX_FILE_CHARS) });
    } catch {
      // A missing reference file leaves the skill usable.
    }
  }
  return { unchanged: false, skill, etag: res.headers.get("etag") };
}

export type LoadedSkill = Pick<AccountSkill, "id" | "name" | "description" | "body" | "version"> & { files: SkillFile[] };

/**
 * Pure: the skills whose description matches the message, best first, within
 * the budget. A match is two or more shared words, or one for a message of
 * three words or fewer, after stop words are dropped.
 */
export function matchSkills(skills: LoadedSkill[], message: string, budget = SKILL_BUDGET): LoadedSkill[] {
  const words = new Set(tokens(message));
  if (words.size === 0) return [];
  const scored = skills
    .map((s) => {
      const desc = new Set(tokens(`${s.name.replace(/-/g, " ")} ${s.description}`));
      let shared = 0;
      for (const w of words) if (desc.has(w)) shared++;
      return { s, shared };
    })
    .filter(({ shared }) => shared >= 2 || (shared >= 1 && words.size <= 3))
    .sort((a, b) => b.shared - a.shared);
  const out: LoadedSkill[] = [];
  let used = 0;
  for (const { s } of scored) {
    const size = s.body.length + s.files.reduce((n, f) => n + f.content.length, 0);
    if (used + size > budget) continue;
    out.push(s);
    used += size;
  }
  return out;
}

/** The live skills of one account. */
export async function loadSkills(instagramAccountId: string): Promise<LoadedSkill[]> {
  const rows = await prisma.accountSkill.findMany({
    where: { instagramAccountId, status: "live" },
    select: { id: true, name: true, description: true, body: true, version: true, files: true },
    orderBy: { name: "asc" },
  });
  return rows.map((r) => ({ ...r, files: Array.isArray(r.files) ? (r.files as SkillFile[]) : [] }));
}

/** Look at a URL skill again. A new version goes live by itself only when the owner chose autoAccept. */
export async function refreshSkill(id: string): Promise<{ id: string; changed: boolean; pending: boolean; error?: string }> {
  const s = await prisma.accountSkill.findUniqueOrThrow({ where: { id } });
  if (!s.sourceUrl) return { id, changed: false, pending: false };
  const now = new Date();
  try {
    const read = await fetchSkill(s.sourceUrl, s.etag);
    const pendingHash = (s.pending as { contentHash?: string } | null)?.contentHash;
    if (read.unchanged || skillHash(read.skill) === s.contentHash || skillHash(read.skill) === pendingHash) {
      await prisma.accountSkill.update({ where: { id }, data: { checkedAt: now, lastError: null, ...(read.unchanged ? {} : { etag: read.etag }) } });
      return { id, changed: false, pending: Boolean(s.pending) };
    }
    const contentHash = skillHash(read.skill);
    if (s.autoAccept) {
      await prisma.accountSkill.update({
        where: { id },
        data: { description: read.skill.description, body: read.skill.body, files: read.skill.files, contentHash, version: s.version + 1, etag: read.etag, checkedAt: now, lastError: null, pending: Prisma.DbNull },
      });
      await publishEvent(s.workspaceId, "skill.changed", { skill_id: id, instagram_account_id: s.instagramAccountId, name: s.name, version: s.version + 1, content_hash: contentHash, accepted_by: "autoAccept" });
      return { id, changed: true, pending: false };
    }
    await prisma.accountSkill.update({
      where: { id },
      data: { pending: { ...read.skill, contentHash, fetchedAt: now.toISOString() }, etag: read.etag, checkedAt: now, lastError: null },
    });
    void notifyWorkspace(s.workspaceId, "holds", {
      title: `The skill "${s.name}" changed at its source`,
      body: "The new version waits for you in Settings before any reply follows it.",
      url: `/settings/account/${s.instagramAccountId}#skills`,
      tag: `skill-${id}`,
    });
    return { id, changed: false, pending: true };
  } catch (error) {
    const message = (error instanceof Error ? error.message : String(error)).slice(0, 300);
    await prisma.accountSkill.update({ where: { id }, data: { checkedAt: now, lastError: message } });
    return { id, changed: false, pending: Boolean(s.pending), error: message };
  }
}

/** URL skills not looked at for an hour. */
export async function refreshDueSkills(limit = 20) {
  const due = await prisma.accountSkill.findMany({
    where: { sourceUrl: { not: null }, status: { not: "off" }, OR: [{ checkedAt: null }, { checkedAt: { lt: new Date(Date.now() - 3600_000) } }] },
    select: { id: true },
    take: limit,
  });
  const results = [];
  for (const s of due) results.push(await refreshSkill(s.id));
  return { checked: results.length, changed: results.filter((r) => r.changed).length, pending: results.filter((r) => r.pending).length };
}

/** Pure: a skill written out in the SKILL.md format, so it can be read by any agent. */
export function toSkillMd(name: string, description: string, body: string): string {
  return `---\nname: ${skillName(name)}\ndescription: ${description.replace(/\s+/g, " ").trim()}\n---\n\n${body.trim()}\n`;
}
