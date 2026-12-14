import type { Metadata } from "next";
import type { ReactNode } from "react";
import Link from "next/link";
import { notFound } from "next/navigation";
import PublicSiteHeader from "@/components/public-site-header";
import TemplateVisual from "@/components/template-visual";
import {
  CAMPAIGN_TEMPLATES,
  getCampaignTemplate,
  getCampaignTemplateSlugs,
  type CampaignTemplate,
} from "@/lib/templates/campaign-templates";

type Props = { params: Promise<{ slug: string }> };

const RELATED_COUNT = 3;
const card = "border border-border bg-white/[0.035]";
const primaryButton =
  "inline-flex items-center justify-center bg-cyan-300 px-6 py-3 text-sm font-bold text-zinc-950 transition hover:bg-cyan-200";

async function templateFor({ params }: Props) {
  return getCampaignTemplate((await params).slug);
}

export function generateStaticParams() {
  return getCampaignTemplateSlugs().map((slug) => ({ slug }));
}

export async function generateMetadata(props: Props): Promise<Metadata> {
  const template = await templateFor(props);
  if (!template) return { title: "Template Not Found - Slipnote" };

  const { title, summary, category, audience } = template;
  return {
    title: `${title} - Instagram Comment to DM Template`,
    description: summary,
    keywords: [
      `${title} template`,
      "Instagram comment to DM template",
      "Instagram DM campaign template",
      category,
      audience,
    ],
  };
}

export default async function TemplateDetailPage(props: Props) {
  const template = await templateFor(props);
  if (!template) notFound();

  const others = CAMPAIGN_TEMPLATES.filter((t) => t.slug !== template.slug);

  return (
    <main className="min-h-screen bg-background text-foreground">
      <PublicSiteHeader active="templates" />
      <Hero template={template} />

      <section className="mx-auto grid w-full max-w-7xl gap-8 px-5 py-16 sm:px-6 lg:grid-cols-[0.78fr_1.22fr] lg:px-8">
        <aside className="space-y-4">
          <Fact label="Audience">{template.audience}</Fact>
          <Fact label="Setup time">{template.setupMinutes} minutes</Fact>
          <Fact label="Campaign goal">{template.goal}</Fact>
        </aside>
        <Playbook template={template} />
      </section>

      <MoreTemplates templates={others.slice(0, RELATED_COUNT)} />
    </main>
  );
}

function UseTemplate({ slug }: { slug: string }) {
  return (
    <Link href={`/login?template=${slug}`} className={primaryButton}>
      Use this template
    </Link>
  );
}

function Hero({ template }: { template: CampaignTemplate }) {
  return (
    <section className="border-b border-white/10 bg-zinc-950/55">
      <div className="mx-auto grid w-full max-w-7xl gap-10 px-5 py-14 sm:px-6 lg:grid-cols-[0.9fr_1.1fr] lg:px-8 lg:py-20">
        <div>
          <Link
            href="/templates"
            className="text-sm font-semibold text-muted transition hover:text-foreground"
          >
            Back to templates
          </Link>
          <p className="mt-8 text-sm font-bold uppercase tracking-wide text-cyan-200">
            {template.category} template
          </p>
          <h1 className="mt-4 text-5xl font-black leading-[1.02] text-foreground sm:text-6xl">
            {template.title}
          </h1>
          <p className="mt-6 max-w-2xl text-lg leading-8 text-muted">{template.summary}</p>
          <div className="mt-8 flex flex-col gap-3 sm:flex-row">
            <UseTemplate slug={template.slug} />
            <a
              href="#playbook"
              className="inline-flex items-center justify-center border border-border bg-white/[0.04] px-6 py-3 text-sm font-bold text-foreground transition hover:border-border-hover hover:bg-white/[0.08]"
            >
              Read playbook
            </a>
          </div>
        </div>
        <TemplateVisual template={template} />
      </div>
    </section>
  );
}

function Fact({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className={`${card} p-5`}>
      <p className="text-xs font-semibold uppercase tracking-wide text-muted">{label}</p>
      <p className="mt-2 text-lg font-bold text-foreground">{children}</p>
    </div>
  );
}

function Playbook({ template }: { template: CampaignTemplate }) {
  return (
    <div id="playbook" className="space-y-8">
      <section className={`${card} p-6`}>
        <h2 className="text-2xl font-black text-foreground">Campaign Outcome</h2>
        <p className="mt-3 text-base leading-8 text-muted">{template.outcome}</p>
      </section>

      <section className={`${card} p-6`}>
        <h2 className="text-2xl font-black text-foreground">Setup Playbook</h2>
        <ol className="mt-5 space-y-3">
          {template.playbook.map((step, i) => (
            <li key={i} className="grid gap-3 sm:grid-cols-[40px_1fr]">
              <span className="flex h-8 w-8 items-center justify-center bg-cyan-300 text-sm font-black text-zinc-950">
                {i + 1}
              </span>
              <span className="text-sm leading-7 text-muted">{step}</span>
            </li>
          ))}
        </ol>
      </section>

      <section className="grid gap-4 md:grid-cols-2">
        <Checklist title="Best For" items={template.bestFor} />
        <Checklist title="Metrics To Watch" items={template.metrics} />
      </section>

      <section className="border border-cyan-200/20 bg-cyan-300/10 p-6">
        <div className="grid gap-5 lg:grid-cols-[1fr_auto] lg:items-center">
          <div>
            <h2 className="text-2xl font-black text-foreground">Copy this campaign into Slipnote</h2>
            <p className="mt-2 text-sm leading-6 text-muted">
              Sign in, connect Instagram, pick a post or reel, and the
              template copy will be ready for your campaign draft.
            </p>
          </div>
          <UseTemplate slug={template.slug} />
        </div>
      </section>
    </div>
  );
}

function Checklist({ title, items }: { title: string; items: string[] }) {
  return (
    <div className={`${card} p-6`}>
      <h2 className="text-xl font-black text-foreground">{title}</h2>
      <ul className="mt-4 space-y-2">
        {items.map((item, i) => (
          <li key={i} className="text-sm text-muted">
            {item}
          </li>
        ))}
      </ul>
    </div>
  );
}

function MoreTemplates({ templates }: { templates: CampaignTemplate[] }) {
  return (
    <section className="border-t border-white/10 bg-zinc-950/60 py-14">
      <div className="mx-auto w-full max-w-7xl px-5 sm:px-6 lg:px-8">
        <h2 className="text-2xl font-black text-foreground">More templates</h2>
        <div className="mt-6 grid gap-4 md:grid-cols-3">
          {templates.map((t) => (
            <Link
              key={t.slug}
              href={`/templates/${t.slug}`}
              className={`${card} p-5 transition hover:border-border-hover hover:bg-white/[0.055]`}
            >
              <p className="text-xs font-semibold uppercase tracking-wide text-cyan-200">{t.category}</p>
              <h3 className="mt-3 text-lg font-black text-foreground">{t.title}</h3>
              <p className="mt-2 text-sm leading-6 text-muted">{t.summary}</p>
            </Link>
          ))}
        </div>
      </div>
    </section>
  );
}
