import Link from "next/link";
import { SlipnoteWordmark } from "@/components/brand-mark";

/** The frame every legal and reference page shares: a slim header, then one article. */
export default function LegalShell({
  title,
  description,
  updatedAt,
  children,
}: {
  title: string;
  /** One-paragraph summary under the title. */
  description: string;
  /** Shown as "Last updated …"; move it whenever the wording changes. */
  updatedAt: string;
  children: React.ReactNode;
}) {
  return (
    <main className="min-h-screen bg-background text-foreground">
      <header className="border-b border-border">
        <div className="mx-auto flex h-16 max-w-5xl items-center justify-between px-5">
          <Link href="/" className="flex items-center gap-3">
            <SlipnoteWordmark />
          </Link>
          <Link href="/login" className="text-sm font-semibold text-muted transition hover:text-foreground">
            Sign in
          </Link>
        </div>
      </header>

      <article className="mx-auto max-w-3xl px-5 py-14">
        <p className="text-sm font-semibold uppercase text-accent">Last updated {updatedAt}</p>
        <h1 className="mt-4 text-4xl font-black text-foreground sm:text-5xl">{title}</h1>
        <p className="mt-5 text-base leading-8 text-muted">{description}</p>
        <div className="mt-10 space-y-8 text-sm leading-7 text-foreground">{children}</div>
      </article>
    </main>
  );
}
