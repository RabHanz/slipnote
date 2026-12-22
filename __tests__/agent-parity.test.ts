import { readFileSync, readdirSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/auth", () => ({ getCurrentUserId: async () => null, getCurrentWorkspaceId: async () => null }));

import { capabilities } from "@/lib/capabilities/registry";
import { toolList } from "@/lib/capabilities/mcp";
import { openApiDocument } from "@/lib/capabilities/openapi";

/**
 * Parity: every action a person has in the app is a capability, and every
 * capability is an MCP tool and a REST route. This fails when someone adds a
 * route or a UI call that bypasses the layer.
 */

const ROOT = join(__dirname, "..");

/** Routes that are not product actions, each with the reason it is outside the layer. */
const EXEMPT: Record<string, string> = {
  "app/api/auth/[...nextauth]/route.ts": "sign-in itself (NextAuth)",
  "app/api/health/route.ts": "liveness probe",
  "app/api/webhook/route.ts": "Meta's inbound webhook, signed by Meta",
  "app/api/instagram/callback/route.ts": "OAuth redirect back from Instagram",
  "app/api/instagram/connect/route.ts": "browser redirect into Instagram's sign-in; agents get the link from get_connect_link",
  "app/api/workspace/invitations/accept/route.ts": "the invited person accepts for themselves, signed in as that person",
  "app/api/service/attachments/route.ts": "VentureOS service-token API, kept stable for its one consumer",
  "app/api/service/capture-flows/route.ts": "VentureOS service-token API, kept stable for its one consumer",
  "app/api/service/purchase/route.ts": "VentureOS service-token API, kept stable for its one consumer",
  "app/api/v1/[...path]/route.ts": "the REST adapter itself",
  "app/api/v1/openapi.json/route.ts": "the generated spec",
};
const EXEMPT_PREFIXES = ["app/api/cron/", "app/api/oauth/"];

function walk(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    if (name === "node_modules" || name === "generated") continue;
    if (statSync(path).isDirectory()) walk(path, out);
    else out.push(path);
  }
  return out;
}

const routeFiles = walk(join(ROOT, "app/api"))
  .filter((p) => p.endsWith("route.ts"))
  .map((p) => relative(ROOT, p));
const caps = capabilities();
const names = new Set(caps.map((c) => c.name));

describe("agent parity", () => {
  it("every app route is a thin adapter over an existing capability (or exempt with a reason)", () => {
    const offenders: string[] = [];
    for (const file of routeFiles) {
      if (EXEMPT[file] || EXEMPT_PREFIXES.some((p) => file.startsWith(p))) continue;
      const source = readFileSync(join(ROOT, file), "utf8");
      const used = [...source.matchAll(/sessionRoute\("([\w.]+)"\)/g)].map((m) => m[1]);
      const exported = [...source.matchAll(/export (?:async function|const) (GET|POST|PATCH|PUT|DELETE)\b/g)].map((m) => m[1]);
      if (used.length === 0 || used.length !== exported.length) offenders.push(`${file}: handlers outside the layer`);
      for (const name of used) if (!names.has(name)) offenders.push(`${file}: unknown capability ${name}`);
    }
    expect(offenders).toEqual([]);
  });

  it("every exempt route still exists (so the list cannot rot)", () => {
    for (const file of Object.keys(EXEMPT)) expect(routeFiles).toContain(file);
  });

  it("every /api URL the UI calls is a layer route", () => {
    const ui = [...walk(join(ROOT, "app")), ...walk(join(ROOT, "components"))].filter((p) => p.endsWith(".tsx"));
    const missing: string[] = [];
    for (const file of ui) {
      const source = readFileSync(file, "utf8");
      for (const m of source.matchAll(/fetch\(\s*[`"](\/api\/[^`"?$]+)/g)) {
        // "/api/instagram/accounts/${id}/resubscribe" → app/api/instagram/accounts/[id]/resubscribe/route.ts
        const url = m[1].replace(/\/$/, "");
        const candidates = routeFiles.filter((r) => {
          const parts = r.replace(/^app/, "").replace(/\/route\.ts$/, "").split("/");
          const want = url.split("/");
          // "/api/people/${id}" is cut at the id, so the route one segment deeper is the one it calls.
          const deeper = m[1].endsWith("/") && parts.length === want.length + 1 && /^\[.+\]$/.test(parts[want.length]) && want.every((w, i) => w === parts[i]);
          return deeper || (parts.length === want.length && parts.every((p, i) => p === want[i] || /^\[.+\]$/.test(p) || want[i].startsWith("$")));
        });
        const layered = candidates.some((r) => !EXEMPT[r] || r.includes("invitations/accept"));
        if (!layered) missing.push(`${relative(ROOT, file)} → ${url}`);
      }
    }
    expect(missing).toEqual([]);
  });

  it("every agent capability is an MCP tool and a REST route, and names are unique", () => {
    const tools = toolList();
    const doc = openApiDocument();
    const agentCaps = caps.filter((c) => !c.humanOnly);
    expect(new Set(caps.map((c) => c.tool)).size).toBe(caps.length);
    expect(new Set(caps.map((c) => `${c.rest.method} ${c.rest.path}`)).size).toBe(caps.length);
    for (const cap of agentCaps) {
      expect(cap.tool).toMatch(/^[a-z][a-z0-9_]{2,63}$/);
      expect(tools.map((t) => t.name)).toContain(cap.tool);
      const op = (doc.paths[`/api/v1${cap.rest.path}`] as Record<string, { operationId: string }>)?.[cap.rest.method.toLowerCase()];
      expect(op?.operationId).toBe(cap.tool);
    }
    expect(tools.length).toBe(agentCaps.length);
  });

  it("annotations and safety flags agree with what each capability does", () => {
    for (const cap of caps) {
      expect(cap.annotations.readOnlyHint, cap.name).toBe(cap.scope === "read");
      if (cap.annotations.destructiveHint && cap.name !== "holds.confirm") {
        expect(Boolean(cap.hold || cap.humanOnly), `${cap.name} is destructive without a hold`).toBe(true);
      }
      if (cap.sideEffect) expect(cap.scope, cap.name).toBe("send");
      expect(cap.description.length, cap.name).toBeGreaterThan(20);
    }
  });

  it("every write tool asks for a reason, and every send tool for an idempotency key", () => {
    for (const tool of toolList()) {
      const cap = caps.find((c) => c.tool === tool.name)!;
      const required = (tool.inputSchema.required as string[]) ?? [];
      if (cap.scope !== "read") expect(required, tool.name).toContain("reason");
      if (cap.sideEffect) expect(required, tool.name).toContain("idempotency_key");
    }
  });
});
