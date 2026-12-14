import { EMAIL_PROVIDER_ID, signIn } from "@/lib/auth";
import { getCampaignTemplate, type CampaignTemplate } from "@/lib/templates/campaign-templates";
import { SlipnoteWordmark } from "@/components/brand-mark";

export const metadata = {
  title: "Login - Slipnote",
  description: "Sign in to manage Instagram comment-to-DM campaigns.",
};

interface LoginQuery {
  /** "1" once the magic link has been sent. */
  checkEmail?: string;
  /** Where to land after signing in; Auth.js only follows same-site addresses. */
  callbackUrl?: string;
  /** A gallery template's slug: after sign-in its campaign draft opens. */
  template?: string;
  /** Set by Auth.js; AccessDenied means the email isn't on ALLOWED_EMAILS. */
  error?: string;
}

/** Sign-in is by magic link only: the owner gives an email, Auth.js mails the link. */
export default async function LoginPage({ searchParams }: { searchParams: Promise<LoginQuery> }) {
  const query = await searchParams;
  const template = getCampaignTemplate(query.template);
  const linkSent = query.checkEmail === "1";
  const refused = query.error === "AccessDenied";
  const redirectTo =
    query.callbackUrl ?? (template ? `/campaigns/new?template=${template.slug}` : null) ?? "/dashboard";

  async function sendMagicLink(formData: FormData) {
    "use server";
    await signIn(EMAIL_PROVIDER_ID, { email: String(formData.get("email") ?? ""), redirectTo });
  }

  return (
    <div className="grid min-h-dvh lg:grid-cols-[minmax(0,1.1fr)_minmax(0,1fr)]">
      <Pitch />
      <section className="flex items-center px-6 py-10 sm:px-12">
        <div className="w-full max-w-md">
          <div className="mb-8">
            <h1 className="text-5xl leading-none text-foreground">Sign in</h1>
            <p className="text-muted text-sm leading-relaxed mt-3 max-w-sm">
              {template
                ? `Sign in to use the ${template.title} template.`
                : "Enter your email and we will send you a sign-in link. No password."}
            </p>
          </div>
          <div>
            {template && !linkSent && <ChosenTemplate template={template} />}
            {refused && (
              <div className="mb-5 rounded border border-warning/20 bg-warning/10 p-4 text-sm text-warning">
                That email is not on the list for this workspace. Ask the owner of this Slipnote to add it, then
                try again with the same address.
              </div>
            )}
            {query.error && !refused && (
              <div className="mb-5 rounded border border-error/20 bg-error/10 p-4 text-sm text-error">
                The sign-in link could not be sent or has expired. Enter your email again for a new one.
              </div>
            )}
            {linkSent ? <CheckYourEmail /> : <EmailForm action={sendMagicLink} />}
          </div>
        </div>
      </section>
    </div>
  );
}

/** The product in one exchange: a comment in public, a note in private. */
function Pitch() {
  return (
    <section className="flex flex-col justify-between gap-8 bg-foreground px-6 py-8 text-background sm:px-12 lg:py-12">
      <span className="[&_svg_path:first-child]:fill-background">
        <SlipnoteWordmark size="text-3xl" />
      </span>
      <div className="max-w-xl">
        <p className="font-display text-4xl leading-[1.05] sm:text-6xl">
          Someone comments <span className="italic text-accent">FRIDGE</span>. A note slips into their DMs.
        </p>
        <div className="mt-8 hidden max-w-sm space-y-3 sm:block" aria-hidden="true">
          <p className="-rotate-1 border border-background/25 px-4 py-3 text-sm text-background/80">
            <span className="font-medium text-background">sam.builds</span> FRIDGE please!
          </p>
          <p className="ml-10 rotate-[0.8deg] bg-background px-4 py-3 text-sm text-foreground shadow-[3px_3px_0_var(--color-accent)]">
            Here is the printable fridge sheet. Stick it up tonight.
          </p>
        </div>
      </div>
      <p className="label-mono !text-background/60">Comment in, DM out</p>
    </section>
  );
}

function ChosenTemplate({ template }: { template: CampaignTemplate }) {
  return (
    <div className="mb-5 border border-accent/20 bg-accent/10 p-4">
      <p className="text-xs font-semibold uppercase tracking-wide text-accent">Template selected</p>
      <p className="mt-2 text-sm font-semibold text-foreground">{template.title}</p>
    </div>
  );
}

function CheckYourEmail() {
  return (
    <div className="text-center py-4">
      <h2 className="text-lg font-semibold mb-2">Check your email</h2>
      <p className="text-sm text-muted">We sent you a secure sign-in link. Open it on this device to continue.</p>
    </div>
  );
}

function EmailForm({ action }: { action: (formData: FormData) => Promise<void> }) {
  return (
    <form action={action} className="space-y-5">
      <div className="space-y-2">
        <label htmlFor="email" className="block text-sm font-medium text-foreground">
          Your email
        </label>
        <input
          id="email"
          name="email"
          type="email"
          required
          autoComplete="email"
          placeholder="you@company.com"
          className="w-full px-4 py-3 rounded bg-surface border border-border text-sm text-foreground placeholder:text-muted/70 focus:border-accent focus:outline-none transition-colors"
        />
      </div>
      <button
        type="submit"
        className="w-full inline-flex items-center justify-center gap-2 rounded-sm bg-accent px-6 py-3.5 text-sm font-semibold text-white transition-colors hover:bg-accent-hover"
      >
        Send me a sign-in link
      </button>
    </form>
  );
}
