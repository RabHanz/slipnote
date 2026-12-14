import type { Metadata } from "next";
import LegalShell from "@/components/legal-shell";

export const metadata: Metadata = {
  title: "Data Deletion - Slipnote",
  description: "How Slipnote customers can disconnect Instagram and request account or campaign data deletion.",
};

// Meta App Review reads this page: change the wording only deliberately, and move the date with it.
const UPDATED = "May 24, 2026";
const SUMMARY =
  "Use this page for Meta App Review and customer requests about removing Slipnote account, workspace, Instagram, and campaign data.";

const SECTIONS: Array<{ title: string; text: string }> = [
  {
    title: "Disconnect Instagram",
    text: "Sign in, open Settings, and select Disconnect. This removes the stored Instagram connection token and stops campaigns from sending private replies for that workspace.",
  },
  {
    title: "Delete Workspace Data",
    text: "To delete workspace, campaign, log, webhook, billing reference, and operational diagnostic data, contact support from the email address used to sign in. Include the workspace name and the Instagram username connected to the workspace.",
  },
  {
    title: "Verification",
    text: "We may ask you to verify control of the email address or connected business account before deleting data. Deletion requests are processed as quickly as practical unless retention is required for legal, billing, fraud prevention, or security reasons.",
  },
];

export default function DataDeletionPage() {
  return (
    <LegalShell title="Data Deletion" description={SUMMARY} updatedAt={UPDATED}>
      {SECTIONS.map(({ title, text }) => (
        <section key={title}>
          <h2 className="text-xl font-bold text-foreground">{title}</h2>
          <p className="mt-3">{text}</p>
        </section>
      ))}
    </LegalShell>
  );
}
