import type { Metadata } from "next";
import LegalShell from "@/components/legal-shell";

export const metadata: Metadata = {
  title: "Privacy Policy - Slipnote",
  description:
    "How Slipnote handles Instagram account data, webhook payloads, billing data, and customer campaign information.",
};

// The policy's text is legal wording: change it only deliberately, and move the date with it.
const UPDATED = "May 24, 2026";
const SUMMARY =
  "Slipnote helps businesses send Meta-compliant private replies when people comment on connected Instagram posts or reels.";

const SECTIONS: Array<{ title: string; text: string }> = [
  {
    title: "Data We Collect",
    text: "We collect account email addresses for authentication, workspace and billing metadata, connected Instagram account identifiers, encrypted Instagram access tokens, campaign settings, webhook payloads, comments needed to process campaigns, delivery logs, and operational diagnostics.",
  },
  {
    title: "How We Use Data",
    text: "We use this data to authenticate users, connect Instagram integrations, match comment keywords, send private replies through the official Meta APIs, prevent duplicate sends, troubleshoot failures, and protect the service.",
  },
  {
    title: "Instagram And Meta Data",
    text: "Slipnote does not ask for Instagram passwords, scrape Instagram, or use browser automation. Instagram tokens are encrypted at rest and are used only to perform actions authorized by the connected business account.",
  },
  {
    title: "Subprocessors",
    text: "The production service may use hosting, database, Redis queue, email, and observability providers such as Vercel, Railway, PostgreSQL, Redis, and Resend. These providers process data only as needed to run the service.",
  },
  {
    title: "Retention And Deletion",
    text: "Customers can disconnect Instagram from settings, which removes the stored Instagram connection and stops campaigns. For account or data deletion, follow the Data Deletion page linked from the footer.",
  },
  {
    title: "Contact",
    text: "For privacy questions or to have your data removed, contact Meliura Ltd through meliura.com, or write to 128 City Road, London EC1V 2NX.",
  },
];

export default function PrivacyPage() {
  return (
    <LegalShell title="Privacy Policy" description={SUMMARY} updatedAt={UPDATED}>
      {SECTIONS.map(({ title, text }) => (
        <section key={title}>
          <h2 className="text-xl font-bold text-foreground">{title}</h2>
          <p className="mt-3">{text}</p>
        </section>
      ))}
    </LegalShell>
  );
}
