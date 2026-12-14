import { describe, expect, it } from "vitest";
import { eventsOfDmLog, triggerOf, type DmLogRow } from "@/lib/spine/project";

const at = (min: number) => new Date(Date.UTC(2026, 11, 14, 8, min));
function row(over: Partial<DmLogRow> = {}): DmLogRow {
  return {
    id: "log1",
    workspaceId: "w1",
    automationId: "pb_1",
    instagramAccountId: "acct_1",
    commenterId: "ig_9",
    commenterName: "ann",
    commentText: "START please",
    commentId: "c_1",
    matchedKeyword: "START",
    status: "PENDING",
    attempts: 0,
    dmSentAt: null,
    errorMessage: null,
    publicReplySentAt: null,
    publicReplyText: null,
    variant: null,
    createdAt: at(0),
    updatedAt: at(5),
    ...over,
  };
}

describe("the delivery log as events", () => {
  it("tells what started a row from its comment id", () => {
    expect(triggerOf("c_1")).toEqual({ kind: "comment", parentKey: "comment:c_1" });
    expect(triggerOf("dm:mid_1")).toEqual({ kind: "message", parentKey: "msg:mid_1" });
    expect(triggerOf("reveal:ig_9")).toEqual({ kind: "tap", parentKey: null });
    expect(triggerOf("files:ig_9")).toEqual({ kind: "files_tap", parentKey: null });
  });

  it("projects every kind of row the same way as before", () => {
    const rows = {
      pendingComment: row(),
      sentWithReply: row({ status: "SENT", dmSentAt: at(2), publicReplySentAt: at(1), publicReplyText: "Check your DMs", variant: 1 }),
      sentNoTime: row({ status: "SENT" }),
      message: row({ commentId: "dm:mid_1", status: "SENT", dmSentAt: at(2), commenterName: null, matchedKeyword: null }),
      revealTap: row({ commentId: "reveal:ig_9", status: "SENT", dmSentAt: at(3) }),
      filesTap: row({ commentId: "files:ig_9", status: "FAILED", attempts: 3, errorMessage: "window closed" }),
      failed: row({ status: "FAILED", attempts: 2, errorMessage: "rate" }),
      skipped: row({ status: "SKIPPED_PLAN_LIMIT", errorMessage: "limit" }),
      processing: row({ status: "PROCESSING" }),
    };
    expect(Object.fromEntries(Object.entries(rows).map(([name, r]) => [name, eventsOfDmLog(r)]))).toMatchSnapshot();
  });
});
