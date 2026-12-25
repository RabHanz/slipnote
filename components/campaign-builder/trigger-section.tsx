/** The campaign's name and account, and which posts it listens on. */

import AccountSelect, { type AccountOption } from "@/components/account-select";
import PostPicker from "@/components/post-picker";
import { Section } from "@/components/form-bits";
import { INPUT_CLASS, Radio, type SectionProps } from "./fields";

export function NameAndAccount({ form, update, accounts }: SectionProps & { accounts: AccountOption[] }) {
  return (
    <div className="space-y-3">
      <label className="text-sm font-semibold text-foreground">
        Name <span className="font-normal text-muted">(optional, only you see it)</span>
      </label>
      <input
        value={form.name}
        onChange={(e) => update({ name: e.target.value })}
        placeholder="e.g. Fridge sheet"
        className={INPUT_CLASS}
        maxLength={100}
      />
      {/* With one account there is nothing to choose. */}
      {accounts.length > 1 && (
        <div className="pt-2">
          <AccountSelect
            accounts={accounts}
            value={form.instagramAccountId}
            // A post belongs to one account, so switching drops the choice.
            onChange={(id) => update({ instagramAccountId: id, postId: null, postUrl: null, postThumb: null })}
            includeAll={false}
            label="Instagram account"
          />
        </div>
      )}
    </div>
  );
}

export function TriggerSection({
  form,
  update,
  usedPosts,
  sharedPostUrl,
}: SectionProps & {
  /** Posts other campaigns on this account already use: postId -> campaign name. */
  usedPosts: Record<string, string>;
  /** A post link shared into the app, preselected in the picker. */
  sharedPostUrl: string | null;
}) {
  return (
    <Section id="when" title="When someone comments on">
      <Radio checked={form.triggerScope === "specific"} onSelect={() => update({ triggerScope: "specific" })}>
        a specific post or reel
      </Radio>
      {form.triggerScope === "specific" && (
        <div className="rounded-lg border border-border p-2">
          {!form.instagramAccountId ? (
            <p className="p-2 text-sm text-muted">Choose the Instagram account first, then its posts show here.</p>
          ) : (
            <PostPicker
              selectedPostId={form.postId}
              instagramAccountId={form.instagramAccountId}
              usedPostIds={usedPosts}
              preselectUrl={sharedPostUrl}
              onSelect={(postId, postUrl, postThumb, postCaption) =>
                update({
                  postId,
                  postUrl: postUrl ?? null,
                  postThumb: postThumb ?? null,
                  postCaption: postCaption ?? "",
                })
              }
            />
          )}
        </div>
      )}
      <Radio checked={form.triggerScope === "any"} onSelect={() => update({ triggerScope: "any" })}>
        any post or reel
      </Radio>
      <Radio checked={form.triggerScope === "next"} onSelect={() => update({ triggerScope: "next" })}>
        next post or reel
      </Radio>
    </Section>
  );
}
