import ConnectionProof from "@/components/connection-proof";
import type { ConnectedAccount, Settings } from "./use-settings";

const outlineLink =
  "inline-flex items-center justify-center rounded border border-border px-4 py-2 text-sm font-medium text-muted hover:text-foreground";

/** A label and a short explanation on the left, a value on the right. */
function Row({ label, hint, children }: { label: string; hint: string; children: React.ReactNode }) {
  return (
    <div className="flex items-center justify-between gap-3 py-3 border-b border-border">
      <div>
        <p className="text-sm font-medium text-foreground">{label}</p>
        <p className="text-xs text-muted mt-0.5">{hint}</p>
      </div>
      {children}
    </div>
  );
}

export default function InstagramSection({ settings }: { settings: Settings }) {
  const { accounts } = settings;
  const count = accounts.length;

  return (
    <section className="panel rounded p-4 sm:p-6">
      <h2 className="text-base font-semibold mb-6">Instagram Connection</h2>

      <div className="space-y-4">
        <Row label="Status" hint="Each account below says whether Instagram is really sending us its comments and messages.">
          <span
            className={`px-3 py-1.5 rounded-full text-xs font-medium ${
              count > 0 ? "bg-success/10 text-success" : "bg-warning/10 text-warning"
            }`}
          >
            {count > 0 ? "Signed in" : "Not connected"}
          </span>
        </Row>

        <Row label="Accounts" hint={`${count} connected Instagram profile${count === 1 ? "" : "s"}`}>
          <span className="text-sm text-muted">{count > 0 ? `${count} connected` : "None"}</span>
        </Row>

        <div className="space-y-3 py-3">
          {count === 0 && (
            <p className="text-sm text-muted">Connect an Instagram professional account to launch campaigns.</p>
          )}
          {accounts.map((account) => (
            <AccountCard key={account.id} account={account} settings={settings} />
          ))}
        </div>
      </div>

      <div className="mt-6 pt-4 border-t border-border">
        <p className="mb-3 text-sm text-foreground">On the next screen choose Log in with Instagram.</p>
        <a
          href="/api/instagram/connect"
          className="inline-block px-4 py-2 rounded text-sm font-medium transition-colors bg-accent text-white hover:bg-accent-hover"
        >
          {count > 0 ? "Connect another account" : "Connect Instagram"}
        </a>
      </div>

      <BeforeYouConnect />
    </section>
  );
}

function AccountCard({ account, settings }: { account: ConnectedAccount; settings: Settings }) {
  const refreshing = settings.isPending("resubscribe", account.id);
  const disconnecting = settings.isPending("disconnect", account.id);

  return (
    <div className="flex flex-col gap-3 rounded border border-border bg-surface/70 p-4 sm:flex-row sm:items-center sm:justify-between">
      <div>
        <p className="text-sm font-semibold text-foreground">@{account.username}</p>
        <p className="mt-1 text-xs text-muted">
          {/* Accounts connected through business login get a token that doesn't expire. */}
          Token expires{" "}
          {account.tokenExpiresAt ? new Date(account.tokenExpiresAt).toLocaleDateString() : "never (business login)"}
        </p>
        <ConnectionProof accountId={account.id} />
      </div>
      <div className="flex flex-wrap gap-2">
        <a href="/settings/integrations" className={outlineLink}>
          Values and integrations
        </a>
        <a href="/settings/agents" className={outlineLink}>
          Agents and API
        </a>
        <a
          href={`/settings/account/${account.id}`}
          className="inline-flex items-center justify-center rounded bg-accent px-4 py-2 text-sm font-medium text-white hover:bg-accent-hover"
        >
          Set up messages
        </a>
        <button
          onClick={() => settings.resubscribe(account.id)}
          disabled={refreshing}
          title="Ask Instagram again for comments, DMs, button taps and story mentions"
          className={`${outlineLink} disabled:opacity-50`}
        >
          {refreshing ? "Refreshing..." : "Refresh connection"}
        </button>
        <button
          onClick={() => settings.disconnect(account.id)}
          disabled={disconnecting}
          className="inline-flex items-center justify-center rounded border border-error/20 px-4 py-2 text-sm font-medium text-error transition-all hover:border-error/40 hover:bg-error/10 disabled:opacity-50"
        >
          {disconnecting ? "Disconnecting..." : "Disconnect"}
        </button>
      </div>
    </div>
  );
}

/** The things that most often stop an account from connecting, in the order people hit them. */
function BeforeYouConnect() {
  return (
    <div className="mt-4 rounded border border-border bg-surface/70 p-4 text-sm text-muted">
      <p className="font-semibold text-foreground">Before you connect</p>
      <ol className="mt-2 list-decimal space-y-2 pl-5">
        <li>
          The Instagram account has to be a Creator or Business account. To switch, takes about 30 seconds: in the
          Instagram app open your profile, then Menu, Settings and activity, Account type and tools, Switch to
          professional account, and pick Creator.
        </li>
        <li>You do not need a Facebook account or a Facebook Page.</li>
        <li>
          When Meta asks, pick the business and tick every Instagram account you want here. Each one shows up as its
          own account. To add another one later, press the button again and tick it too.
        </li>
        <li>
          If you log in with Instagram, say yes to &ldquo;Allow access to messages&rdquo;, or replies cannot be sent. If
          you log in with Facebook, turn it on in the Instagram app: Settings and activity, Messages and story replies,
          Message controls, Connected tools.
        </li>
        <li>
          While this app is not reviewed by Meta, only Instagram accounts the owner has invited as testers can connect.
          If yours is refused, ask the owner to send you a tester invite, then accept it on instagram.com: Settings, Apps
          and websites, Tester invites.
        </li>
      </ol>
    </div>
  );
}
