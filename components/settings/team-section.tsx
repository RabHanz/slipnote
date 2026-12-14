import type { GrantableRole, Settings } from "./use-settings";

export default function TeamSection({ settings }: { settings: Settings }) {
  const { team } = settings;
  return (
    <section className="panel rounded p-4 sm:p-6">
      <h2 className="text-base font-semibold mb-6">Team</h2>
      <div className="space-y-3">
        {team?.members.map(({ id, role, user }) => (
          <div key={id} className="flex items-center justify-between gap-4 border-b border-border py-3 last:border-0">
            <div className="min-w-0">
              <p className="truncate text-sm font-medium text-foreground">{user.name ?? user.email ?? "Unknown member"}</p>
              <p className="text-xs text-muted">{user.email}</p>
            </div>
            <span className="rounded-full border border-border px-3 py-1 text-xs font-semibold text-muted">{role}</span>
          </div>
        ))}
      </div>

      {team?.invitations.length ? <PendingInvites settings={settings} /> : null}
      {settings.canManageTeam && <InviteForm settings={settings} />}
    </section>
  );
}

/** Invitations not yet accepted, each with its link to pass on. Only owners and admins can withdraw one. */
function PendingInvites({ settings }: { settings: Settings }) {
  return (
    <div className="mt-6 border-t border-border pt-4">
      <p className="mb-3 text-xs font-semibold uppercase tracking-wide text-zinc-500">Pending invites</p>
      <div className="space-y-3">
        {settings.team!.invitations.map((invitation) => (
          <div
            key={invitation.id}
            className="flex flex-col gap-3 rounded border border-border bg-surface/70 p-3 sm:flex-row sm:items-center sm:justify-between"
          >
            <div className="min-w-0">
              <p className="truncate text-sm font-medium text-foreground">{invitation.email}</p>
              <p className="truncate text-xs text-muted">
                {invitation.role} · {invitation.inviteUrl}
              </p>
            </div>
            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => void navigator.clipboard?.writeText(invitation.inviteUrl)}
                className="rounded-lg border border-border px-3 py-1.5 text-xs font-medium text-muted transition-colors hover:border-border-hover hover:text-foreground"
              >
                Copy
              </button>
              {settings.canManageTeam && (
                <button
                  type="button"
                  onClick={() => settings.revoke(invitation.id)}
                  disabled={settings.isPending("revoke", invitation.id)}
                  className="rounded-lg border border-error/20 px-3 py-1.5 text-xs font-medium text-error transition-colors hover:bg-error/10 disabled:opacity-50"
                >
                  Revoke
                </button>
              )}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

function InviteForm({ settings }: { settings: Settings }) {
  const { inviteForm: form } = settings;
  const inviting = settings.isPending("invite");
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        void settings.invite();
      }}
      className="mt-6 grid gap-3 border-t border-border pt-4 sm:grid-cols-[1fr_140px_auto]"
    >
      <input
        type="email"
        value={form.email}
        onChange={(e) => form.setEmail(e.target.value)}
        placeholder="teammate@agency.com"
        className="rounded border border-border bg-surface px-4 py-2 text-sm text-foreground outline-none transition-colors focus:border-accent/40"
        required
      />
      <select
        value={form.role}
        onChange={(e) => form.setRole(e.target.value as GrantableRole)}
        className="rounded border border-border bg-surface px-3 py-2 text-sm text-foreground outline-none transition-colors focus:border-accent/40"
      >
        <option value="MEMBER">Member</option>
        <option value="ADMIN">Admin</option>
      </select>
      <button
        type="submit"
        disabled={inviting}
        className="rounded bg-accent px-4 py-2 text-sm font-semibold text-white transition-colors hover:bg-accent-hover disabled:opacity-50"
      >
        {inviting ? "Inviting..." : "Invite"}
      </button>
      {form.error && <p className="sm:col-span-3 text-sm text-error">{form.error}</p>}
    </form>
  );
}
