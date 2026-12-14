import type { Metadata } from "next";
import LegalShell from "@/components/legal-shell";

export const metadata: Metadata = {
  title: "Meta App Review Support - Slipnote",
  description: "Meta App Review notes for Slipnote's official Instagram private reply workflow.",
};

// Meta's reviewers read this page: change the wording only deliberately, and move the date with it.
const UPDATED = "May 24, 2026";
const SUMMARY =
  "Slipnote is designed for Instagram professional accounts that want to send private replies after keyword comments on their own posts or reels.";

const SECTIONS: Array<{ title: string; text: string }> = [
  {
    title: "User Flow",
    text: "A business owner signs in by email, connects an Instagram professional account through Meta OAuth, creates a keyword campaign for a post or reel, and receives a webhook when someone comments. Slipnote queues the event, deduplicates it, checks rate limits, then sends a private reply using the comment ID.",
  },
  {
    title: "Compliance Position",
    text: "The app uses official Meta APIs, verifies webhook signatures, encrypts tokens, avoids scraping, avoids password collection, and sends no more than one private reply for a matched campaign/comment pair.",
  },
  {
    title: "Review Test Notes",
    text: "Reviewers can use a Meta test business, connect an Instagram professional account, create a keyword such as LINK, comment that keyword on the selected media, and confirm that the private reply is sent and logged once.",
  },
];

export default function MetaReviewPage() {
  return (
    <LegalShell title="Meta App Review Support" description={SUMMARY} updatedAt={UPDATED}>
      {SECTIONS.map(({ title, text }) => (
        <section key={title}>
          <h2 className="text-xl font-bold text-foreground">{title}</h2>
          <p className="mt-3">{text}</p>
        </section>
      ))}
    </LegalShell>
  );
}
