import type { Capability } from "./core";
import { automationCapabilities } from "./defs/automations";
import { accountCapabilities } from "./defs/accounts";
import { audienceCapabilities } from "./defs/audience";
import { insightCapabilities } from "./defs/insights";
import { workspaceCapabilities } from "./defs/workspace";
import { agentCapabilities } from "./defs/agents";
import { notificationCapabilities } from "./defs/notifications";
import { peopleCapabilities } from "./defs/people";
import { knowledgeCapabilities } from "./defs/knowledge";
import { postCapabilities } from "./defs/posts";

let all: Capability[] | null = null;

/** Every capability, in the order the docs list them. */
export function capabilities(): Capability[] {
  all ??= [
    ...automationCapabilities,
    ...insightCapabilities,
    ...accountCapabilities,
    ...audienceCapabilities,
    ...workspaceCapabilities,
    ...agentCapabilities,
    ...notificationCapabilities,
    ...peopleCapabilities,
    ...knowledgeCapabilities,
    ...postCapabilities,
  ] as Capability[];
  return all;
}

export function getCapability(name: string): Capability | undefined {
  return capabilities().find((c) => c.name === name);
}

export function getCapabilityByTool(tool: string): Capability | undefined {
  return capabilities().find((c) => c.tool === tool);
}

/** Capabilities an agent can call (everything except the human-only ones). */
export function agentCapabilitiesList(): Capability[] {
  return capabilities().filter((c) => !c.humanOnly);
}
