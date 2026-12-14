import { describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";

const { notFound } = vi.hoisted(() => ({
  notFound: vi.fn(() => {
    throw new Error("NOT_FOUND");
  }),
}));
vi.mock("next/navigation", () => ({ notFound }));

import TemplatePage, {
  generateMetadata,
  generateStaticParams,
} from "../app/templates/[slug]/page";
import { CAMPAIGN_TEMPLATES, getCampaignTemplateSlugs } from "../lib/templates/campaign-templates";

const params = (slug: string) => ({ params: Promise.resolve({ slug }) });

describe("template detail page", () => {
  it("prerenders one page per template", () => {
    expect(generateStaticParams()).toEqual(getCampaignTemplateSlugs().map((slug) => ({ slug })));
  });

  it("describes each template for search", async () => {
    for (const t of CAMPAIGN_TEMPLATES) {
      expect(await generateMetadata(params(t.slug))).toMatchSnapshot(t.slug);
    }
  });

  it("titles an unknown slug as not found", async () => {
    expect(await generateMetadata(params("nope"))).toEqual({ title: "Template Not Found - Slipnote" });
  });

  it("sends an unknown slug to the 404 page", async () => {
    await expect(TemplatePage(params("nope"))).rejects.toThrow("NOT_FOUND");
    expect(notFound).toHaveBeenCalledOnce();
  });

  it("renders each template's page", async () => {
    for (const t of CAMPAIGN_TEMPLATES) {
      expect(renderToStaticMarkup(await TemplatePage(params(t.slug)))).toMatchSnapshot(t.slug);
    }
  });

  it("links the three first other templates, never itself", async () => {
    const html = renderToStaticMarkup(await TemplatePage(params(CAMPAIGN_TEMPLATES[1].slug)));
    const more = html.slice(html.indexOf("More templates"));
    const linked = [...more.matchAll(/href="\/templates\/([^"]+)"/g)].map((m) => m[1]);
    expect(linked).toEqual([0, 2, 3].map((i) => CAMPAIGN_TEMPLATES[i].slug));
  });
});
