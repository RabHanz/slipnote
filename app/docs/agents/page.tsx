import type { Metadata } from "next";
import LegalShell from "@/components/legal-shell";

export const metadata: Metadata = {
  title: "Agents and API - Slipnote",
  description: "Connect Claude Code, Cursor, Codex or any MCP client to Slipnote. Keys, scopes, holds, webhooks and the REST API.",
};

const code = "rounded bg-surface px-1 py-0.5 font-mono text-[0.85em]";
const block = "mt-3 overflow-x-auto rounded bg-surface p-3 font-mono text-sm";

export default function AgentsDocsPage() {
  return (
    <LegalShell
      title="Agents and API"
      description="Anything you can do in Slipnote, an agent can do too. It goes through the same code the app runs, so the two never disagree."
      updatedAt="December 1, 2026"
    >
      <section>
        <h2 className="text-xl font-bold text-foreground">Quickstart</h2>
        <p className="mt-3">
          Make a key in Settings → Agents and give it a name. The name appears beside everything the agent changes. Then:
        </p>
        <pre className={block}>{`npx slipnote login --url https://your-slipnote --key sk_slip_…
npx slipnote init`}</pre>
        <p className="mt-3">
          <code className={code}>init</code> adds Slipnote as an MCP server to Claude Code, Cursor or Codex, whichever you have. Start a new
          session and ask what happened this week.
        </p>
      </section>

      <section>
        <h2 className="text-xl font-bold text-foreground">Without the CLI</h2>
        <pre className={block}>{`claude mcp add --transport http slipnote https://your-slipnote/mcp`}</pre>
        <p className="mt-3">
          Claude Code opens a sign-in page where you tick what it may do. Any MCP client that supports OAuth signs in the same way. If you
          would rather call HTTP, every tool is also a route under <code className={code}>/api/v1</code>, described in{" "}
          <a className="underline" href="/api/v1/openapi.json">
            /api/v1/openapi.json
          </a>
          . Send the key as <code className={code}>Authorization: Bearer sk_slip_…</code>.
        </p>
      </section>

      <section>
        <h2 className="text-xl font-bold text-foreground">Scopes</h2>
        <p className="mt-3">
          <strong>read</strong> sees everything. <strong>write</strong> makes and changes campaigns and settings. <strong>send</strong>{" "}
          messages people. A key gets only what you tick, and an agent signed in by a team member who is not an admin can only read.
        </p>
      </section>

      <section>
        <h2 className="text-xl font-bold text-foreground">Holds</h2>
        <p className="mt-3">
          Some things never happen on an agent&apos;s word alone: deleting a campaign, sending a broadcast, disconnecting an account, and adding
          or removing a team member. The call comes back with a preview of exactly what would happen and a hold id. Nothing runs until the
          agent calls <code className={code}>confirm_hold</code> or you press Confirm in Settings → Agents. Holds expire after 24 hours.
        </p>
      </section>

      <section>
        <h2 className="text-xl font-bold text-foreground">Reasons, dry runs and retries</h2>
        <p className="mt-3">
          Every change takes a short reason, and the app shows it beside the row: &ldquo;Added by Claude through Claude Code: to test the
          launch keyword&rdquo;. Add <code className={code}>dry_run</code> to check a change without making it. Anything that sends needs an{" "}
          <code className={code}>idempotency_key</code>. Retry with the same key and the message still goes out once.
        </p>
      </section>

      <section>
        <h2 className="text-xl font-bold text-foreground">Instagram&apos;s rules</h2>
        <p className="mt-3">
          Instagram lets you DM someone only within 24 hours of their last message, so outside that window the call is refused with{" "}
          <code className={code}>window_closed</code>. Replies share the hourly limit with your campaigns. Past it you get{" "}
          <code className={code}>rate_limited</code> and the number of seconds to wait.
        </p>
      </section>

      <section>
        <h2 className="text-xl font-bold text-foreground">Recently deleted</h2>
        <p className="mt-3">A deleted campaign stops at once. For 30 days you, or an agent, can bring it back.</p>
      </section>

      <section>
        <h2 className="text-xl font-bold text-foreground">Webhooks</h2>
        <p className="mt-3">
          Add an https URL in Settings → Agents and pick the events you want: <code className={code}>comment.matched</code>,{" "}
          <code className={code}>dm.sent</code>, <code className={code}>dm.failed</code>, <code className={code}>lead.captured</code> and{" "}
          <code className={code}>link.opened</code>. Each POST carries a <code className={code}>Slipnote-Signature</code> header,{" "}
          <code className={code}>t=&lt;unix time&gt;,v1=&lt;hex&gt;</code>, where v1 is the HMAC-SHA256 of{" "}
          <code className={code}>&lt;t&gt;.&lt;body&gt;</code> with your secret. A delivery that fails is retried for about a day, and the
          delivery log shows every try. Use the <code className={code}>Slipnote-Delivery</code> id to ignore a repeat.
        </p>
      </section>

      <section>
        <h2 className="text-xl font-bold text-foreground">Errors</h2>
        <p className="mt-3">
          Every error carries a <code className={code}>code</code> a program can act on and a <code className={code}>next_step</code> a person
          can read. The common ones are <code className={code}>insufficient_scope</code>, <code className={code}>reason_required</code>,{" "}
          <code className={code}>window_closed</code> and <code className={code}>plan_required</code>.
        </p>
      </section>
    </LegalShell>
  );
}
