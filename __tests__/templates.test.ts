import { describe, expect, it } from "vitest";
import {
  CAMPAIGN_TEMPLATES,
  getCampaignTemplate,
  getCampaignTemplateSlugs,
} from "../lib/templates/campaign-templates";

describe("campaign templates", () => {
  it("ships the public launch template set", () => {
    expect(getCampaignTemplateSlugs()).toEqual([
      "dtc-product-link",
      "real-estate-lead-form",
      "fitness-plan",
      "course-webinar",
      "beauty-price-list",
      "restaurant-menu",
      "event-rsvp",
      "creator-media-kit",
    ]);
  });

  it("defines complete clone data for every template", () => {
    for (const template of CAMPAIGN_TEMPLATES) {
      expect(template.title).toBeTruthy();
      expect(template.goal).toBeTruthy();
      expect(template.keywords.length).toBeGreaterThanOrEqual(3);
      expect(template.dmMessage).toContain("{username}");
      expect(template.playbook.length).toBeGreaterThanOrEqual(4);
    }
  });

  it("finds templates by slug and returns null for unknown slugs", () => {
    expect(getCampaignTemplate("dtc-product-link")?.title).toBe(
      "DTC Product Link Drop"
    );
    expect(getCampaignTemplate("missing-template")).toBeNull();
    expect(getCampaignTemplate(undefined)).toBeNull();
  });
});

describe("campaign template shape", () => {
  it("returns the same object the list holds, and null for empty slugs", () => {
    expect(getCampaignTemplate("event-rsvp")).toBe(CAMPAIGN_TEMPLATES[6]);
    expect(getCampaignTemplate("")).toBeNull();
    expect(getCampaignTemplate(null)).toBeNull();
  });

  it("gives every template the fields the gallery renders", () => {
    for (const t of CAMPAIGN_TEMPLATES) {
      for (const field of [t.title, t.category, t.audience, t.summary, t.goal, t.triggerExample, t.privateReplyPreview, t.outcome]) {
        expect(field.trim()).toBe(field);
        expect(field.length).toBeGreaterThan(2);
      }
      expect(t.keywords).toHaveLength(3);
      for (const k of t.keywords) expect(k).toMatch(/^[A-Z]+$/);
      // the comment shown on the card fires the first keyword
      expect(t.triggerExample.toUpperCase()).toContain(t.keywords[0]);
      expect(t.dmMessage).toMatch(/\{username\}.*https:\/\/\S+$/);
      expect(t.privateReplyPreview).not.toContain("{username}");
      expect(Number.isInteger(t.setupMinutes)).toBe(true);
      expect(t.setupMinutes).toBeGreaterThanOrEqual(3);
      expect(t.setupMinutes).toBeLessThanOrEqual(5);
      expect(t.playbook).toHaveLength(4);
      expect(t.bestFor).toHaveLength(3);
      expect(t.metrics).toHaveLength(3);
    }
  });

});
