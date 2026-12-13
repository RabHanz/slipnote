import { describe, expect, it } from "vitest";
import {
  ENFORCED_HOURLY_REPLY_CEILING,
  captureFlowBodySchema,
  findKeywordCollision,
  normaliseKeyword,
  toAutomationData,
  type RivalAutomation,
} from "@/lib/service/capture-flow";
import { RATE_LIMIT_MAX } from "@/lib/utils/rate-limiter";

const BODY = {
  workspace_id: "ws_1",
  flow_key: "niche-scoreboard/SCORE",
  instagram_account_id: "17841400000000000",
  trigger: "comment" as const,
  keyword: "SCORE",
  reply_text: "Here it is.",
  link_url: "https://whop.com/example",
  hourly_reply_ceiling: 200,
};

function rival(overrides: Partial<RivalAutomation> = {}): RivalAutomation {
  return {
    id: "auto_rival",
    name: "Existing campaign",
    keywords: ["SCORE"],
    matchAnyWord: false,
    dmTriggerEnabled: false,
    matchAnyPost: true,
    pendingNextReel: false,
    postId: null,
    ...overrides,
  };
}

describe("captureFlowBodySchema", () => {
  it("accepts the body the VentureOS adapter sends", () => {
    expect(captureFlowBodySchema.parse(BODY)).toEqual(BODY);
  });

  it("rejects an unknown field rather than silently dropping it", () => {
    const result = captureFlowBodySchema.safeParse({ ...BODY, follow_gate: true });
    expect(result.success).toBe(false);
  });

  it("rejects a ceiling above Meta's published cap", () => {
    expect(
      captureFlowBodySchema.safeParse({
        ...BODY,
        hourly_reply_ceiling: RATE_LIMIT_MAX + 1,
      }).success
    ).toBe(false);
  });

  it("rejects a keyword longer than the contract's 40 characters", () => {
    expect(
      captureFlowBodySchema.safeParse({ ...BODY, keyword: "x".repeat(41) }).success
    ).toBe(false);
  });

  it("rejects a destination that is not a URL", () => {
    expect(
      captureFlowBodySchema.safeParse({ ...BODY, link_url: "whop.com/example" }).success
    ).toBe(false);
  });

  it("rejects an unknown trigger", () => {
    expect(
      captureFlowBodySchema.safeParse({ ...BODY, trigger: "live" }).success
    ).toBe(false);
  });
});

describe("toAutomationData", () => {
  it("maps a comment flow onto an any-post, keyword campaign", () => {
    const data = toAutomationData(captureFlowBodySchema.parse(BODY), "idem-1");
    expect(data).toMatchObject({
      name: "niche-scoreboard/SCORE",
      keywords: ["SCORE"],
      matchAnyWord: false,
      wholeWordMatch: true,
      matchAnyPost: true,
      pendingNextReel: false,
      postId: null,
      dmTriggerEnabled: false,
      dmMessage: "Here it is.",
      isActive: true,
      serviceIdempotencyKey: "idem-1",
    });
  });

  it("maps a dm flow onto a DM-trigger campaign with no post target", () => {
    const data = toAutomationData(
      captureFlowBodySchema.parse({ ...BODY, trigger: "dm" }),
      "idem-2"
    );
    // Upstream's comment selector is `{ postId: mediaId } OR { matchAnyPost }`,
    // so a row with neither can never be pulled into the comment stream.
    expect(data.dmTriggerEnabled).toBe(true);
    expect(data.matchAnyPost).toBe(false);
    expect(data.postId).toBeNull();
    expect(data.pendingNextReel).toBe(false);
  });

  it("carries the flow key into the name an operator sees", () => {
    const data = toAutomationData(captureFlowBodySchema.parse(BODY), "idem-3");
    expect(data.name).toBe(BODY.flow_key);
  });
});

describe("ENFORCED_HOURLY_REPLY_CEILING", () => {
  it("is the throttle the worker actually applies, not the one requested", () => {
    // If upstream ever makes the ceiling per-campaign, this assertion is the
    // thing that should fail and force the route to report the real number.
    expect(ENFORCED_HOURLY_REPLY_CEILING).toBe(RATE_LIMIT_MAX);
    expect(ENFORCED_HOURLY_REPLY_CEILING).not.toBe(BODY.hourly_reply_ceiling);
  });
});

describe("normaliseKeyword", () => {
  it("folds case, accents and punctuation the way the matcher does", () => {
    expect(normaliseKeyword("PREÇO")).toBe(normaliseKeyword("preco"));
    expect(normaliseKeyword("SCORE!")).toBe("score");
  });
});

describe("findKeywordCollision", () => {
  it("finds a live campaign already answering the same word on comments", () => {
    expect(
      findKeywordCollision([rival()], { keyword: "SCORE", trigger: "comment" })?.id
    ).toBe("auto_rival");
  });

  it("compares keywords the way the worker matches them", () => {
    expect(
      findKeywordCollision([rival({ keywords: ["score"] })], {
        keyword: "SCORE",
        trigger: "comment",
      })
    ).not.toBeNull();
  });

  it("treats a match-any-word campaign as colliding with everything", () => {
    expect(
      findKeywordCollision([rival({ keywords: [], matchAnyWord: true })], {
        keyword: "ANYTHING",
        trigger: "comment",
      })
    ).not.toBeNull();
  });

  it("counts a specific-post campaign, because an any-post flow covers that post too", () => {
    expect(
      findKeywordCollision([rival({ matchAnyPost: false, postId: "media_1" })], {
        keyword: "SCORE",
        trigger: "comment",
      })
    ).not.toBeNull();
  });

  it("counts a pending-next-reel campaign, which gets a post the moment one is published", () => {
    expect(
      findKeywordCollision(
        [rival({ matchAnyPost: false, postId: null, pendingNextReel: true })],
        { keyword: "SCORE", trigger: "comment" }
      )
    ).not.toBeNull();
  });

  it("does not cross the comment and DM surfaces", () => {
    const dmOnly = rival({
      matchAnyPost: false,
      postId: null,
      dmTriggerEnabled: true,
    });
    expect(
      findKeywordCollision([dmOnly], { keyword: "SCORE", trigger: "comment" })
    ).toBeNull();
    expect(
      findKeywordCollision([rival()], { keyword: "SCORE", trigger: "dm" })
    ).toBeNull();
    expect(
      findKeywordCollision([dmOnly], { keyword: "SCORE", trigger: "dm" })
    ).not.toBeNull();
  });

  it("ignores a different word", () => {
    expect(
      findKeywordCollision([rival({ keywords: ["OTHER"] })], {
        keyword: "SCORE",
        trigger: "comment",
      })
    ).toBeNull();
  });

  it("never lets a flow collide with itself on update", () => {
    expect(
      findKeywordCollision([rival({ id: "auto_self" })], {
        keyword: "SCORE",
        trigger: "comment",
        selfId: "auto_self",
      })
    ).toBeNull();
  });
});

describe("capture flow attachments", () => {
  it("sets files only when the caller sends them, so a re-arm keeps existing ones", () => {
    const pdf = { type: "file" as const, url: "https://or.test/m/t/a.pdf" };
    expect(toAutomationData(captureFlowBodySchema.parse({ ...BODY, attachments: [pdf] }), "k").dmAttachments).toEqual([pdf]);
    expect("dmAttachments" in toAutomationData(captureFlowBodySchema.parse(BODY), "k")).toBe(false);
    expect(captureFlowBodySchema.safeParse({ ...BODY, attachments: [{ type: "gif", url: "x" }] }).success).toBe(false);
  });
});
