/**
 * Set an account's brandVoice from its docs/voices/<username>.md file, so the
 * owner's rulings on how replies read stay versioned data and never code.
 *
 *   npx tsx scripts/set-brand-voice.ts --username rabeehanzla --file docs/voices/rabeehanzla.md          # show what changes
 *   npx tsx scripts/set-brand-voice.ts --username rabeehanzla --file docs/voices/rabeehanzla.md --apply  # write it
 *
 * The previous text is printed before it is replaced, so the change can be undone by hand.
 */
import { readFileSync } from "fs";
import { prisma } from "@/lib/db/client";
import { voiceFromDoc } from "@/lib/smart/voice";

const arg = (name: string) => {
  const i = process.argv.indexOf(`--${name}`);
  return i > 0 ? process.argv[i + 1] : undefined;
};

async function main() {
  const username = arg("username");
  const file = arg("file");
  if (!username || !file) throw new Error("Usage: --username <instagram username> --file <docs/voices/x.md> [--apply]");
  const voice = voiceFromDoc(readFileSync(file, "utf8"));
  if (!voice) throw new Error(`${file} has no \`\`\`voice block`);
  const accounts = await prisma.instagramAccount.findMany({ where: { username }, select: { id: true, brandVoice: true } });
  if (accounts.length !== 1) throw new Error(`Expected one account @${username}, found ${accounts.length}`);
  const [account] = accounts;
  console.log(`@${username}: ${account.brandVoice?.length ?? 0} characters now, ${voice.length} in ${file}.`);
  if (account.brandVoice === voice) return console.log("Already the same. Nothing to do.");
  console.log("--- current (keep this to undo) ---\n" + (account.brandVoice ?? "(none)"));
  if (!process.argv.includes("--apply")) return console.log("Dry run: pass --apply to write it.");
  await prisma.instagramAccount.update({ where: { id: account.id }, data: { brandVoice: voice } });
  console.log("Written.");
}

main()
  .catch((error) => {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
