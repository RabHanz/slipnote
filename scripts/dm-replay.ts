/**
 * Replay a person's real DMs through the decide path, as a dry run that sends
 * nothing to them: for each message they wrote, the person record is cut at
 * that moment, assembled, and decided on with the real model. Prints the
 * context it assembled and what it would have done (the reply, or the
 * escalation and the notice the owner would get). Writes nothing.
 *
 *   npx tsx scripts/dm-replay.ts --username rabeehanzla --igsid 2662048804307820
 *   ... --email-owner   # also email the last escalation's notice to the owners, marked as a dry run (proves the channel)
 */
import { prisma } from "@/lib/db/client";
import { getBaseUrl } from "@/lib/env";
import { assemble, loadRecord } from "@/lib/person/context";
import { accountBrain } from "@/lib/knowledge/brain";
import { emailOwners, escalationNotice } from "@/lib/person/escalate";
import { decideDm, type EscalationStyle } from "@/lib/smart/dm-answer";

const arg = (name: string) => {
  const i = process.argv.indexOf(`--${name}`);
  return i > 0 ? process.argv[i + 1] : undefined;
};

async function main() {
  const username = arg("username");
  const igsid = arg("igsid");
  if (!username || !igsid) throw new Error("Usage: --username <account> --igsid <person's id on that account> [--email-owner]");
  const account = await prisma.instagramAccount.findFirstOrThrow({
    where: { username },
    select: { id: true, workspaceId: true, username: true, name: true, brandVoice: true, escalationReply: true },
  });
  const full = await loadRecord({ workspaceId: account.workspaceId, instagramAccountId: account.id, igsid });
  const inbound = full.events.filter((e) => e.type === "message.received" && typeof (e.data as { text?: string }).text === "string");
  console.log(`# Replay for @${account.username}, person ${full.personId} (@${full.username ?? "?"}): ${full.events.length} events, ${inbound.length} messages with words\n`);
  let lastNotice: ReturnType<typeof escalationNotice> | null = null;
  for (const m of inbound) {
    const text = (m.data as { text: string }).text;
    // The record as it stood when the message arrived: nothing from after it.
    const record = { ...full, events: full.events.filter((e) => e.occurredAt <= m.occurredAt && !(e.type === "message.sent" && e.occurredAt >= m.occurredAt)) };
    const context = assemble(record, text);
    console.log(`## Message at ${m.occurredAt.toISOString()} (UTC): "${text}"\n`);
    console.log("### Context assembled");
    console.log(`slot [4] owner's answers:\n${context.rulings || "(none yet)"}`);
    console.log(`slot [5] remembered about them:\n${context.recall || "(nothing yet)"}`);
    console.log(`slot [6] timeline:\n${context.timeline}`);
    console.log(`facts: ${JSON.stringify(context.facts)}; used ${context.used.events.length} events, ${context.used.memory.length} memory rows; dropped ${JSON.stringify(context.dropped)}\n`);
    const style = (["partial", "hold", "handoff"].includes(account.escalationReply) ? account.escalationReply : "partial") as EscalationStyle;
    const recent = record.events.filter((e) => e.type === "message.sent").map((e) => String((e.data as { text?: string }).text ?? ""));
    const decision = await decideDm({
      text,
      brand: account.name?.trim() || `@${account.username}`,
      brandVoice: account.brandVoice,
      // Reads run for real (they only read); a tool that writes is reported, never held or run.
      ...(await accountBrain(account, text, { personId: full.personId, igsid, username: full.username, eventKey: null, dryRun: true })),
      recent,
      context,
      style,
    });
    console.log("### Decision (nothing sent)");
    console.log(JSON.stringify(decision, null, 2));
    if (decision?.escalate) {
      lastNotice = escalationNotice({
        id: "dry-run",
        username: full.username,
        accountUsername: account.username,
        message: text,
        reason: decision.escalate.reason,
        ownerQuestion: decision.escalate.ownerQuestion,
        draft: decision.escalate.draft,
        sentMeanwhile: decision.reply,
        baseUrl: getBaseUrl(),
      });
      console.log(`\n### What the owner would be told\nSubject: ${lastNotice.subject}\n\n${lastNotice.text}`);
    }
    console.log("\n");
  }
  if (process.argv.includes("--email-owner") && lastNotice) {
    const proof = {
      ...lastNotice,
      subject: `[dry run] ${lastNotice.subject}`,
      text: `This is a dry-run replay of a real DM through the new escalation path. Nothing was sent to the person.\n\n${lastNotice.text}`,
      html: `<p><b>This is a dry-run replay of a real DM through the new escalation path. Nothing was sent to the person.</b></p>${lastNotice.html}`,
    };
    const out = await emailOwners(account.workspaceId, proof, account.name?.split("|")[0].trim() || "Slipnote");
    console.log(`# Owner email: ${JSON.stringify(out)}`);
  }
}

main()
  .catch((error) => {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
