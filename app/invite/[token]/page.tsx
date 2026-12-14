import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { SlipnoteWordmark } from "@/components/brand-mark";
import InvitationAcceptCard from "@/components/invitation-accept-card";
import { auth } from "@/lib/auth";
import { prisma } from "@/lib/db/client";

export const metadata: Metadata = {
  title: "Accept Workspace Invitation - Slipnote",
  robots: { index: false, follow: false },
};

/** Where an invitation email's link lands. Used or unknown links are a 404; out-of-date ones say so. */
export default async function InvitePage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const [session, invitation] = await Promise.all([
    auth(),
    prisma.workspaceInvitation.findUnique({ where: { token }, include: { workspace: { select: { name: true } } } }),
  ]);
  if (!invitation || invitation.status !== "PENDING") notFound();

  const expired = invitation.expiresAt <= new Date();

  return (
    <main className="min-h-screen bg-background text-foreground">
      <div className="mx-auto flex min-h-screen w-full max-w-xl flex-col justify-center px-5 py-12">
        <Link href="/" className="mb-8">
          <SlipnoteWordmark />
        </Link>
        <section className="border border-border bg-surface p-8">
          <p className="text-xs font-semibold uppercase tracking-wide text-accent">Workspace invitation</p>
          <h1 className="mt-4 text-3xl font-black leading-tight text-foreground">Join {invitation.workspace.name}</h1>
          <p className="mt-4 text-sm leading-6 text-muted">
            You were invited as {invitation.role.toLowerCase()} for {invitation.email}.
          </p>
          <div className="mt-8">
            {expired ? (
              <p className="text-sm text-error">This invitation has expired. Ask the workspace owner to resend it.</p>
            ) : (
              <InvitationAcceptCard token={token} isSignedIn={!!session?.user?.id} invitedEmail={invitation.email} />
            )}
          </div>
        </section>
      </div>
    </main>
  );
}
