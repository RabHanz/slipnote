import { redirect } from "next/navigation";
import { prisma } from "@/lib/db/client";
import { getCurrentWorkspaceContext } from "@/lib/workspace-access";

/**
 * The consent screen an MCP client sends the person to (OAuth authorization
 * code with PKCE). The person picks what the agent may do; the form posts to
 * /api/oauth/authorize, which issues the code.
 */

/** Each scope as the person reads it, in the order the boxes appear. */
const SCOPE_TEXT: Record<string, string> = {
  read: "See your campaigns, inbox, people, leads and numbers",
  write: "Make and change campaigns and settings (deletes wait for your OK)",
  send: "Send DMs and broadcasts (broadcasts wait for your OK)",
};
const DEFAULT_SCOPE = "read write";

/** The request fields the form hands on to the token step. */
const CARRIED_FIELDS = ["client_id", "redirect_uri", "state", "code_challenge"];

type Params = Record<string, string | undefined>;
type OAuthClient = { name: string; redirectUris: string[] };

/** A request we can honour: a registered client, one of its own redirect URIs, and a PKCE S256 challenge. */
function isCompleteRequest(client: OAuthClient | null, params: Params): client is OAuthClient {
  return Boolean(
    client &&
      params.redirect_uri &&
      client.redirectUris.includes(params.redirect_uri) &&
      params.response_type === "code" &&
      params.code_challenge &&
      params.code_challenge_method === "S256"
  );
}

function InvalidLink() {
  return (
    <main className="mx-auto max-w-md p-8">
      <h1 className="text-lg font-semibold">This sign-in link is not valid</h1>
      <p className="mt-2 text-sm text-muted">Start the connection again from your agent.</p>
    </main>
  );
}

function ScopeChoices({ asked }: { asked: string[] }) {
  return (
    <fieldset className="space-y-2">
      <legend className="text-sm font-semibold">Allow it to</legend>
      {Object.entries(SCOPE_TEXT).map(([scope, text]) => (
        <label key={scope} className="flex items-start gap-2 text-sm">
          <input type="checkbox" name="scope" value={scope} defaultChecked={asked.includes(scope)} className="mt-1" />
          {text}
        </label>
      ))}
    </fieldset>
  );
}

export default async function AuthorizePage({ searchParams }: { searchParams: Promise<Params> }) {
  const params = await searchParams;
  const client = params.client_id ? await prisma.oAuthClient.findUnique({ where: { id: params.client_id } }) : null;
  if (!isCompleteRequest(client, params)) return <InvalidLink />;

  const signedIn = await getCurrentWorkspaceContext();
  if (!signedIn) {
    const thisLink = `/oauth/authorize?${new URLSearchParams(params as Record<string, string>)}`;
    redirect(`/login?callbackUrl=${encodeURIComponent(thisLink)}`);
  }
  const asked = (params.scope ?? DEFAULT_SCOPE).split(/\s+/).filter((scope) => scope in SCOPE_TEXT);

  return (
    <main className="mx-auto max-w-md space-y-6 p-8">
      <div>
        <p className="label-mono">Slipnote</p>
        <h1 className="mt-2 font-display text-3xl leading-tight">
          {client.name} wants to work in {signedIn.workspace.name}
        </h1>
        <p className="mt-2 text-sm text-muted">
          It acts as you. Everything it changes is labelled with its name and reason, and you can switch it off in Settings → Agents.
        </p>
      </div>
      <form method="post" action="/api/oauth/authorize" className="space-y-4">
        {CARRIED_FIELDS.map((field) => (
          <input key={field} type="hidden" name={field} value={params[field] ?? ""} />
        ))}
        <ScopeChoices asked={asked} />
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
