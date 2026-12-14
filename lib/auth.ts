/**
 * Sign-in: magic links only, sessions kept in the database. Links go out
 * through Resend, or through your own SMTP server when EMAIL_SERVER is set.
 * ALLOWED_EMAILS, when set, limits who may sign in (see lib/env.ts).
 */
import NextAuth, { type NextAuthConfig } from "next-auth";
import Nodemailer from "next-auth/providers/nodemailer";
import Resend from "next-auth/providers/resend";
import { PrismaAdapter } from "@auth/prisma-adapter";
import { prisma } from "@/lib/db/client";
import { ensureWorkspaceForUser, getPrimaryWorkspace } from "@/lib/workspace";
import { isEmailAllowedToSignIn } from "@/lib/env";

const sender = process.env.EMAIL_FROM ?? "Slipnote <login@example.com>";
const smtpServer = process.env.EMAIL_SERVER;

/** The provider the login form signs in with; it depends on how mail is sent. */
export const EMAIL_PROVIDER_ID = smtpServer ? "nodemailer" : "resend";

const mailer = smtpServer
  ? Nodemailer({ server: smtpServer, from: sender })
  : // Without a key the app still starts; sending a link then fails with Resend's own error.
    Resend({ apiKey: process.env.RESEND_API_KEY ?? "missing-resend-api-key", from: sender });

export const authConfig = {
  adapter: PrismaAdapter(prisma as unknown as Parameters<typeof PrismaAdapter>[0]),
  providers: [mailer],
  callbacks: {
    // Asked before a link is sent (so a refused address gets none) and again when it is used.
    async signIn({ user }) {
      return isEmailAllowedToSignIn(user?.email);
    },
    async session({ session, user }) {
      if (session.user) session.user.id = user.id;
      return session;
    },
  },
  events: {
    // Every new person starts in a workspace: an invited one, or their own.
    async createUser({ user }) {
      if (user.id) await ensureWorkspaceForUser(user.id, user.email);
    },
  },
  pages: { signIn: "/login", verifyRequest: "/verify-request", error: "/login" },
  session: { strategy: "database" },
  trustHost: true,
  secret: process.env.NEXTAUTH_SECRET,
} satisfies NextAuthConfig;

export const { handlers, auth, signIn, signOut } = NextAuth(authConfig);

export async function getCurrentUserId(): Promise<string | null> {
  return (await auth())?.user?.id ?? null;
}

/** The signed-in person's workspace, creating one if they somehow have none. */
export async function getCurrentWorkspaceId(): Promise<string | null> {
  const userId = await getCurrentUserId();
  if (!userId) return null;

  const workspace = await getPrimaryWorkspace(userId);
  if (workspace) return workspace.id;

  const user = await prisma.user.findUnique({ where: { id: userId }, select: { email: true } });
  return (await ensureWorkspaceForUser(userId, user?.email)).id;
}
