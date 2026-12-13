import { json, type CapabilityContext, type Input } from "@/lib/capabilities/core";
import { z } from "zod";
import { draftCampaign } from "@/lib/campaign-draft";
import { SmartModelUnavailable } from "@/lib/smart/llm";


export const bodySchema = z.object({ description: z.string().trim().min(10).max(2000) });

/** Draft a campaign from a description. Saves nothing; the editor shows it for review. */
export async function POST(ctx: CapabilityContext, input: Input) {
  const parsed = bodySchema.safeParse(input);
  if (!parsed.success) {
    return json({ success: false, error: "Describe the campaign in a sentence or two" }, { status: 400 });
  }
  try {
    const draft = await draftCampaign(parsed.data.description);
    if (!draft) return json({ success: false, error: "The draft didn't come out right. Try again" }, { status: 502 });
    return json({ success: true, data: draft });
  } catch (error) {
    const message =
      error instanceof SmartModelUnavailable ? "The writing model isn't set up on this instance" : "The draft didn't come out right. Try again";
    return json({ success: false, error: message }, { status: 502 });
  }
}
