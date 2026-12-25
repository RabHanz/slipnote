"use client";

export interface AccountOption {
  id: string;
  username: string;
  instagramId: string;
  name?: string | null;
}

/** Picks one connected Instagram account, or "all" when `includeAll` is on. */
export default function AccountSelect({
  accounts,
  value,
  onChange,
  includeAll = true,
  label = "Instagram account",
}: {
  accounts: AccountOption[];
  /** An account id, "all", or "" while none is chosen. */
  value: string;
  onChange: (value: string) => void;
  includeAll?: boolean;
  label?: string;
}) {
  return (
    <label className="flex flex-col gap-2 text-sm">
      <span className="text-xs font-semibold uppercase tracking-wide text-zinc-500">{label}</span>
      <select
        value={value}
        onChange={(event) => onChange(event.target.value)}
        className="min-w-52 rounded-xl border border-border bg-surface px-3 py-2 text-sm text-foreground outline-none transition-colors focus:border-accent/40"
      >
        {includeAll && <option value="all">All accounts</option>}
        {!includeAll && !value && (
          <option value="" disabled>
            Choose an account
          </option>
        )}
        {accounts.map(({ id, username }) => (
          <option key={id} value={id}>
            @{username}
          </option>
        ))}
      </select>
    </label>
  );
}
