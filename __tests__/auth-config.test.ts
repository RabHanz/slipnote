import { beforeEach, describe, expect, it, vi } from "vitest";

const { m } = vi.hoisted(() => ({
  m: {
    session: null as unknown,
    primary: null as unknown,
    user: null as unknown,
    ensured: [] as unknown[][],
    config: null as unknown,
  },
}));

vi.mock("next-auth", () => ({
  default: (config: unknown) => {
    m.config = config;
    return { handlers: "handlers", auth: async () => m.session, signIn: "signIn", signOut: "signOut" };
  },
}));
vi.mock("next-auth/providers/nodemailer", () => ({ default: (o: unknown) => ({ id: "nodemailer", options: o }) }));
vi.mock("next-auth/providers/resend", () => ({ default: (o: unknown) => ({ id: "resend", options: o }) }));
vi.mock("@auth/prisma-adapter", () => ({ PrismaAdapter: () => "adapter" }));
vi.mock("@/lib/db/client", () => ({ prisma: { user: { findUnique: async (q: unknown) => (m.ensured.push(["findUser", q]), m.user) } } }));
vi.mock("@/lib/workspace", () => ({
  getPrimaryWorkspace: async () => m.primary,
  ensureWorkspaceForUser: async (...args: unknown[]) => (m.ensured.push(["ensure", ...args]), { id: "created" }),
}));

async function load(env: Record<string, string | undefined> = {}) {
  vi.resetModules();
  vi.unstubAllEnvs();
  for (const name of ["EMAIL_SERVER", "EMAIL_FROM", "RESEND_API_KEY", "NEXTAUTH_SECRET", "ALLOWED_EMAILS"]) {
    vi.stubEnv(name, env[name] as string);
    if (env[name] === undefined) delete process.env[name];
  }
  return import("../lib/auth");
}

beforeEach(() => {
  m.session = null;
  m.primary = null;
  m.user = null;
  m.ensured = [];
});

describe("auth config", () => {
  it("sends magic links through Resend by default", async () => {
    const auth = await load({ NEXTAUTH_SECRET: "s" });
    expect(auth.EMAIL_PROVIDER_ID).toBe("resend");
    expect(auth.authConfig).toMatchSnapshot();
  });

  it("uses your SMTP server when EMAIL_SERVER is set", async () => {
    const auth = await load({ EMAIL_SERVER: "smtp://u:p@mail.test", EMAIL_FROM: "Me <me@x.test>", RESEND_API_KEY: "k" });
    expect(auth.EMAIL_PROVIDER_ID).toBe("nodemailer");
    expect(auth.authConfig.providers).toEqual([{ id: "nodemailer", options: { server: "smtp://u:p@mail.test", from: "Me <me@x.test>" } }]);
  });

  it("passes the Resend key and sender when set", async () => {
    const auth = await load({ RESEND_API_KEY: "key", EMAIL_FROM: "A <a@x.test>" });
    expect(auth.authConfig.providers).toEqual([{ id: "resend", options: { apiKey: "key", from: "A <a@x.test>" } }]);
  });

  it("lets only allowed emails sign in", async () => {
    const auth = await load({ ALLOWED_EMAILS: "a@x.test" });
    const signIn = auth.authConfig.callbacks.signIn as unknown as (p: { user?: { email?: string | null } }) => Promise<boolean>;
    expect(await signIn({ user: { email: "A@x.test" } })).toBe(true);
    expect(await signIn({ user: { email: "b@x.test" } })).toBe(false);
    expect(await signIn({})).toBe(false);
  });

  it("puts the user id on the session", async () => {
    const auth = await load();
    const session = auth.authConfig.callbacks.session as unknown as (p: { session: { user?: Record<string, unknown> }; user: { id: string } }) => Promise<unknown>;
    expect(await session({ session: { user: { email: "a" } }, user: { id: "u1" } })).toEqual({ user: { email: "a", id: "u1" } });
    expect(await session({ session: {}, user: { id: "u1" } })).toEqual({});
  });

  it("gives a new user a workspace", async () => {
    const auth = await load();
    const createUser = auth.authConfig.events.createUser as unknown as (p: { user: { id?: string; email?: string } }) => Promise<void>;
    await createUser({ user: { id: "u1", email: "a@x.test" } });
    await createUser({ user: { email: "b@x.test" } });
    expect(m.ensured).toEqual([["ensure", "u1", "a@x.test"]]);
  });
});

describe("current user and workspace", () => {
  it("is null when signed out", async () => {
    const auth = await load();
    expect(await auth.getCurrentUserId()).toBeNull();
    expect(await auth.getCurrentWorkspaceId()).toBeNull();
    m.session = { user: {} };
    expect(await auth.getCurrentUserId()).toBeNull();
  });

  it("returns the primary workspace, or makes one", async () => {
    const auth = await load();
    m.session = { user: { id: "u1" } };
    m.primary = { id: "w1" };
    expect(await auth.getCurrentWorkspaceId()).toBe("w1");
    expect(m.ensured).toEqual([]);
    m.primary = null;
    m.user = { email: "a@x.test" };
    expect(await auth.getCurrentWorkspaceId()).toBe("created");
    expect(m.ensured).toEqual([["findUser", { where: { id: "u1" }, select: { email: true } }], ["ensure", "u1", "a@x.test"]]);
    m.user = null;
    await auth.getCurrentWorkspaceId();
    expect(m.ensured.at(-1)).toEqual(["ensure", "u1", undefined]);
  });
});
