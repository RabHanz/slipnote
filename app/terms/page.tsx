import type { Metadata } from "next";
import LegalShell from "@/components/legal-shell";

export const metadata: Metadata = {
  title: "Terms of Service - Slipnote",
  description: "Terms for using Slipnote's Instagram comment-to-DM campaign software.",
};

// The terms are legal wording: change them only deliberately, and move the date with them.
const UPDATED = "May 24, 2026";
const SUMMARY =
  "These terms define acceptable use for Slipnote's hosted Instagram comment-to-DM campaign service.";

const SECTIONS: Array<{ title: string; text: string }> = [
  {
    title: "Authorized Use",
    text: "You may use Slipnote only with Instagram professional accounts you own or are authorized to manage. You are responsible for the campaigns, keywords, links, and messages you configure.",
  },
  {
    title: "Platform Compliance",
    text: "You agree to follow Meta Platform Terms, Instagram policies, applicable messaging rules, privacy laws, advertising rules, and anti-spam laws. Slipnote may rate-limit, pause, or disable campaigns that create compliance, abuse, security, or deliverability risk.",
  },
  {
    title: "Availability",
    text: "Slipnote depends on third-party platforms including Meta, email, hosting, database, and queue providers. We work to operate the service reliably, but uninterrupted availability is not guaranteed.",
  },
  {
    title: "Open-Source Core",
    text: "The public repository is MIT licensed. Hosted SaaS infrastructure, managed support, agency workflows, analytics, reports, and other paid service features may be provided separately from the open-source core.",
  },
];

export default function TermsPage() {
  return (
    <LegalShell title="Terms of Service" description={SUMMARY} updatedAt={UPDATED}>
      {SECTIONS.map(({ title, text }) => (
        <section key={title}>
          <h2 className="text-xl font-bold text-foreground">{title}</h2>
          <p className="mt-3">{text}</p>
        </section>
      ))}
    </LegalShell>
  );
}
