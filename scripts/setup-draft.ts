/**
 * The one-step setup (setup_account) from the command line: prints the draft
 * for an account and applies nothing. With --refresh it first reads every due
 * knowledge source, and with --ask it then answers one question as a dry run
 * (test_answer: nothing sent, nothing recorded).
 *
 *   npx tsx scripts/setup-draft.ts --username themarginapp [--refresh] [--ask "how do shared lists work?"]
 */
import { prisma } from "@/lib/db/client";
import { accountBrain } from "@/lib/knowledge/brain";
import { draftSetup } from "@/lib/knowledge/setup";
import { refreshDue } from "@/lib/knowledge/sources";
import { decideDm, type EscalationStyle } from "@/lib/smart/dm-answer";

const arg = (name: string) => {
  const i = process.argv.indexOf(`--${name}`);
  return i > 0 ? process.argv[i + 1] : undefined;
};

async function main() {
  const username = arg("username");
  if (!username) throw new Error("Usage: --username <account> [--refresh] [--ask <question>]");
  const account = await prisma.instagramAccount.findFirstOrThrow({ where: { username }, select: { id: true, workspaceId: true, username: true, name: true, brandVoice: true, escalationReply: true } });
  if (process.argv.includes("--refresh")) {
    const r = await refreshDue(50);
    console.log(`# Sources read: ${r.checked}, changed ${r.changed}, failed ${r.failed}`);
    for (const x of r.results) console.log(`  ${x.id}: ${x.status}, version ${x.version}${x.error ? `, ${x.error}` : ""}`);
  }
  const draft = await draftSetup(account.workspaceId, account.id);
  console.log(`# setup_account @${username} (applied: ${draft.applied})\n`);
  console.log(JSON.stringify(draft, null, 2));
  const question = arg("ask");
  if (question) {
    const brain = await accountBrain(account, question, { personId: null, igsid: null, username: null, eventKey: null, dryRun: true });
    const decision = await decideDm({
      text: question,
      brand: account.name?.trim() || `@${account.username}`,
      brandVoice: account.brandVoice,
      recent: [],
      style: (["partial", "hold", "handoff"].includes(account.escalationReply) ? account.escalationReply : "partial") as EscalationStyle,
      ...brain,
    });
    console.log(`\n# test_answer @${username}: ${JSON.stringify(question)}\n`);
    console.log(JSON.stringify({ decision, skills_loaded: brain.skills?.loaded.map((s) => s.name) ?? [] }, null, 2));
  }
}

main()
  .catch((error) => {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
