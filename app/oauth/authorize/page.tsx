import { redirect } from "next/navigation";
import { prisma } from "@/lib/db/client";
import { getCurrentWorkspaceContext } from "@/lib/workspace-access";

/** The consent screen an MCP client sends the person to. */

const SCOPE_TEXT: Record<string, string> = {
  read: "See your campaigns, inbox, people, leads and numbers",
  write: "Make and change campaigns and settings (deletes wait for your OK)",
  send: "Send DMs and broadcasts (broadcasts wait for your OK)",
};

type Params = Record<string, string | undefined>;

export default async function AuthorizePage({ searchParams }: { searchParams: Promise<Params> }) {
  const p = await searchParams;
  const client = p.client_id ? await prisma.oAuthClient.findUnique({ where: { id: p.client_id } }) : null;
  const valid =
    client &&
    p.redirect_uri &&
    client.redirectUris.includes(p.redirect_uri) &&
    p.response_type === "code" &&
    p.code_challenge &&
    p.code_challenge_method === "S256";
  if (!valid) {
    return (
      <main className="mx-auto max-w-md p-8">
        <h1 className="text-lg font-semibold">This sign-in link is not valid</h1>
        <p className="mt-2 text-sm text-muted">Start the connection again from your agent.</p>
      </main>
    );
  }
  const context = await getCurrentWorkspaceContext();
  if (!context) {
    const back = `/oauth/authorize?${new URLSearchParams(p as Record<string, string>).toString()}`;
    redirect(`/login?callbackUrl=${encodeURIComponent(back)}`);
  }
  const asked = (p.scope ?? "read write").split(/\s+/).filter((s) => s in SCOPE_TEXT);

  return (
    <main className="mx-auto max-w-md space-y-6 p-8">
      <div>
        <p className="label-mono">Slipnote</p>
        <h1 className="mt-2 font-display text-3xl leading-tight">{client.name} wants to work in {context.workspace.name}</h1>
        <p className="mt-2 text-sm text-muted">
          It acts as you. Everything it changes is labelled with its name and reason, and you can switch it off in Settings → Agents.
        </p>
      </div>
      <form method="post" action="/api/oauth/authorize" className="space-y-4">
        {["client_id", "redirect_uri", "state", "code_challenge"].map((k) => (
          <input key={k} type="hidden" name={k} value={p[k] ?? ""} />
        ))}
        <fieldset className="space-y-2">
          <legend className="text-sm font-semibold">Allow it to</legend>
          {Object.entries(SCOPE_TEXT).map(([scope, text]) => (
            <label key={scope} className="flex items-start gap-2 text-sm">
              <input type="checkbox" name="scope" value={scope} defaultChecked={asked.includes(scope)} className="mt-1" />
              {text}
            </label>
          ))}
        </fieldset>
        <div className="flex gap-2">
          <button name="decision" value="allow" className="rounded bg-accent px-4 py-2 text-sm font-semibold text-white hover:bg-accent-hover">
            Allow
          </button>
          <button name="decision" value="deny" className="rounded border border-border px-4 py-2 text-sm text-muted hover:text-foreground">
            Deny
          </button>
        </div>
      </form>
    </main>
  );
}
