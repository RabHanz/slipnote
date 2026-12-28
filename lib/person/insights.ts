/**
 * Insights on the person record (SDTS V5 chapter 9.1, steps 1 to 3): a short
 * summary, a stage and an intent each with the events that show it, and a next
 * best action as an action plan (what is happening, why, the steps in order
 * with their risk class, what is at stake). Written rules only, no model: V5
 * ranks with rules until hundreds of past outcomes exist, so every reading
 * here is labelled a hypothesis under trial and cites its evidence.
 */
export type InsightEvent = { id: string; type: string; occurredAt: Date; instagramAccountId: string | null; automationId: string | null; keyword: string | null; data: unknown };
export type InsightMemory = { id: string; kind: string; statement: string; tier: string; layer: string };
export type InsightEscalation = { id: string; reason: string; status: string; message: string; createdAt: Date };

export const STAGES = ["unknown", "engaged", "received", "clicked", "lead", "customer"] as const;
export type Stage = (typeof STAGES)[number];

export type Reading<T> = { value: T; evidence: string[]; basis: "rule"; status: "hypothesis" };
export type ActionPlan = {
  happening: string;
  why: string;
  evidence: string[];
  steps: Array<{ step: string; riskClass: "R0" | "R1" | "R2" | "R3" | "R4"; capability: string | null }>;
  atStake: string;
  costOfActing: string;
  status: "suggestion";
};
export type Insights = {
  summary: string;
  stage: Reading<Stage>;
  intent: Reading<"wants_the_resource" | "needs_help" | "buying" | "giving_feedback" | "browsing" | "unknown">;
  nextBestAction: ActionPlan | null;
  honesty: string;
};

const str = (v: unknown) => (typeof v === "string" ? v : "");
const STUCK = /\b(stuck|not working|doesn'?t work|not getting|no results|broken|confus|help)\b/i;
const BUY = /\b(price|pricing|cost|how much|hire|quote|budget|build (it|this|one|me)|work with you)\b/i;

/** Pure. */
export function insightsOf(input: {
  username: string | null;
  events: InsightEvent[];
  memory: InsightMemory[];
  escalations: InsightEscalation[];
  campaignNames: Record<string, string>;
}): Insights {
  const ev = [...input.events].sort((a, b) => a.occurredAt.getTime() - b.occurredAt.getTime());
  const of = (...types: string[]) => ev.filter((e) => types.includes(e.type));

  // A purchase paid back in full no longer makes them a customer.
  const saleOf = (e: InsightEvent) => {
    const d = (e.data ?? {}) as Record<string, unknown>;
    return `${str(d.source)}:${str(d.external_id)}`;
  };
  const refunded = new Set(of("conversion.refunded").filter((e) => (e.data as Record<string, unknown> | null)?.full === true).map(saleOf));

  // Stage: the furthest step reached, with the event that shows it.
  const ladder: Array<[Stage, InsightEvent[]]> = [
    ["customer", of("conversion.recorded").filter((e) => str((e.data as Record<string, unknown>)?.kind) === "purchase" && !refunded.has(saleOf(e)))],
    ["lead", [...of("lead.captured"), ...of("conversion.recorded")]],
    ["clicked", of("link.clicked")],
    ["received", of("dm.sent", "message.sent").filter((e) => !(e.data as Record<string, unknown> | null)?.attachment)],
    ["engaged", of("comment.received", "comment.matched", "message.received", "button.tapped")],
  ];
  const reached = ladder.find(([, rows]) => rows.length > 0);
  const stage: Reading<Stage> = {
    value: reached?.[0] ?? "unknown",
    evidence: (reached?.[1] ?? []).slice(-3).map((e) => e.id),
    basis: "rule",
    status: "hypothesis",
  };

  // Intent: from their latest words, then from what they did.
  const said = [...of("message.received", "comment.received")].reverse().find((e) => str((e.data as Record<string, unknown>)?.text ?? (e.data as Record<string, unknown>)?.comment_text));
  const words = said ? str((said.data as Record<string, unknown>).text) || str((said.data as Record<string, unknown>).comment_text) : "";
  const openEsc = input.escalations.filter((e) => e.status === "open");
  let intent: Insights["intent"]["value"] = "unknown";
  let intentEvidence: string[] = [];
  if (BUY.test(words) || openEsc.some((e) => e.reason === "deal")) {
    intent = "buying";
    intentEvidence = [said?.id, ...openEsc.filter((e) => e.reason === "deal").map((e) => e.id)].filter((x): x is string => Boolean(x));
  } else if (STUCK.test(words) || openEsc.some((e) => e.reason === "stuck")) {
    intent = "needs_help";
    intentEvidence = [said?.id, ...openEsc.filter((e) => e.reason === "stuck").map((e) => e.id)].filter((x): x is string => Boolean(x));
  } else if (openEsc.some((e) => e.reason === "complaint")) {
    intent = "giving_feedback";
    intentEvidence = openEsc.map((e) => e.id);
  } else if (of("comment.matched", "button.tapped", "link.clicked").length) {
    intent = "wants_the_resource";
    intentEvidence = of("comment.matched", "button.tapped", "link.clicked").slice(-3).map((e) => e.id);
  } else if (ev.length) {
    intent = "browsing";
    intentEvidence = ev.slice(-2).map((e) => e.id);
  }
  const intentMemory = input.memory.filter((m) => m.kind === "intent");
  intentEvidence.push(...intentMemory.map((m) => m.id));

  // Summary: who, what they asked, what they got, where they are.
  const campaigns = [...new Set(of("dm.sent").map((e) => (e.automationId ? input.campaignNames[e.automationId] ?? e.keyword : e.keyword)).filter(Boolean))];
  const clicks = of("link.clicked").length;
  const asked = of("message.received")
    .map((e) => str((e.data as Record<string, unknown>).text))
    .filter(Boolean)
    .slice(-3);
  const known = input.memory.filter((m) => m.layer === "note" && m.tier !== "E").map((m) => m.statement).slice(0, 3);
  const summary = [
    `${input.username ? `@${input.username}` : "This person"}: ${STAGE_WORDS[stage.value]}.`,
    campaigns.length ? `Got ${campaigns.join(", ")}${clicks ? `, opened the link ${clicks} time${clicks === 1 ? "" : "s"}` : ""}.` : null,
    asked.length ? `Asked: ${asked.map((a) => `"${a.slice(0, 120)}"`).join("; ")}.` : null,
    known.length ? `Known: ${known.join("; ")}.` : null,
    openEsc.length ? `Waiting on you: ${openEsc.length} open escalation${openEsc.length === 1 ? "" : "s"}.` : null,
  ]
    .filter(Boolean)
    .join(" ");

  return { summary, stage, intent: { value: intent, evidence: intentEvidence, basis: "rule", status: "hypothesis" }, nextBestAction: planFor(stage, intent, intentEvidence, openEsc, clicks), honesty: HONESTY };
}

const STAGE_WORDS: Record<Stage, string> = {
  unknown: "no activity on record yet",
  engaged: "has commented or written, nothing sent yet",
  received: "got a DM from the account",
  clicked: "opened a link from the account",
  lead: "left an email or phone, or was reported as a lead",
  customer: "bought",
};

export const HONESTY =
  "Stage, intent and the next step are written rules, not predictions: each cites the events it read. They are hypotheses until enough outcomes exist to test them (SDTS V5 2.2: hundreds of past outcomes).";

function planFor(stage: Reading<Stage>, intent: Insights["intent"]["value"], evidence: string[], open: InsightEscalation[], clicks: number): ActionPlan | null {
  const esc = open[0];
  if (esc) {
    return {
      happening: `They are waiting on an answer that needs you (${esc.reason.replace(/_/g, " ")}).`,
      why: `Their words: "${esc.message.slice(0, 200)}". Instagram lets a reply go for 24 hours after their message.`,
      evidence: [esc.id, ...evidence],
      steps: [
        { step: "Read the drafted reply and answer it, in your words", riskClass: "R3", capability: "answer_escalation" },
        { step: "Keep the answer as account knowledge, so the next person who asks gets it without you", riskClass: "R1", capability: "answer_escalation" },
      ],
      atStake: intent === "buying" ? "A possible paid job; no value is on record yet." : "Their trust in the guide, and whether they get to the result it promises.",
      costOfActing: "A minute of the owner's time.",
      status: "suggestion",
    };
  }
  if (intent === "buying") {
    return {
      happening: "They asked about price or paid work.",
      why: "A buying question in their own words.",
      evidence,
      steps: [{ step: "Reply in the thread with the next step for paid work", riskClass: "R3", capability: "send_dm" }],
      atStake: "A possible paid job; no value is on record yet.",
      costOfActing: "A few minutes.",
      status: "suggestion",
    };
  }
  if (stage.value === "clicked" && clicks >= 2) {
    return {
      happening: `They opened the link ${clicks} times and have not left an email or bought.`,
      why: "Repeated opens with no next step usually mean interest with a question in the way. This is a reading, not a measured rule.",
      evidence: stage.evidence,
      steps: [{ step: "Ask one short question in the DM about what they were trying to do", riskClass: "R3", capability: "send_dm" }],
      atStake: "Moving them from interest to a lead.",
      costOfActing: "One message.",
      status: "suggestion",
    };
  }
  if (stage.value === "received") {
    return {
      happening: "They got the DM but have not opened the link.",
      why: "No link.clicked on record after the DM.",
      evidence: stage.evidence,
      steps: [{ step: "Nothing yet: a follow-up inside the campaign is the place for a nudge", riskClass: "R0", capability: null }],
      atStake: "Small.",
      costOfActing: "None.",
      status: "suggestion",
    };
  }
  return null;
}
