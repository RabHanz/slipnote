import { z } from "zod";
import { getBaseUrl } from "@/lib/env";
import { CODE_STATUS, type Capability } from "./core";
import { agentCapabilitiesList } from "./registry";
import { SERVER_VERSION } from "./mcp";

/** OpenAPI 3.1, generated from the same registry as the MCP tools. */
export function openApiDocument() {
  const paths: Record<string, Record<string, unknown>> = {};
  for (const cap of agentCapabilitiesList()) {
    const path = `/api/v1${cap.rest.path}`;
    const method = cap.rest.method.toLowerCase();
    (paths[path] ??= {})[method] = operation(cap);
  }
  return {
    openapi: "3.1.0",
    info: {
      title: "Slipnote API",
      version: SERVER_VERSION,
      description:
        "Everything the Slipnote app can do. The same capabilities are MCP tools at /mcp. Writes take a reason; deletes, broadcasts and access changes return a hold to confirm; sends need an Idempotency-Key.",
      license: { name: "FSL-1.1-MIT", url: "https://fsl.software/FSL-1.1-MIT.template.md" },
    },
    servers: [{ url: getBaseUrl() }],
    security: [{ apiKey: [] }],
    components: {
      securitySchemes: {
        apiKey: { type: "http", scheme: "bearer", description: "A workspace API key (sk_slip_…) or an OAuth access token." },
      },
      schemas: {
        Error: {
          type: "object",
          required: ["success", "error", "code", "next_step"],
          properties: {
            success: { const: false },
            error: { type: "string" },
            code: { type: "string", enum: Object.keys(CODE_STATUS) },
            next_step: { type: "string" },
          },
        },
        Held: {
          type: "object",
          properties: {
            success: { const: true },
            held: { const: true },
            data: {
              type: "object",
              properties: { hold_id: { type: "string" }, capability: { type: "string" }, preview: {}, expires_at: { type: "string", format: "date-time" } },
            },
          },
        },
      },
    },
    paths,
  };
}

function operation(cap: Capability) {
  const schema = z.toJSONSchema(cap.input, { io: "input", unrepresentable: "any" }) as {
    properties?: Record<string, unknown>;
    required?: string[];
  };
  const pathParams = [...cap.rest.path.matchAll(/\{(\w+)\}/g)].map((m) => m[1]);
  const props = { ...(schema.properties ?? {}) };
  const required = new Set(schema.required ?? []);
  const parameters: unknown[] = pathParams.map((name) => ({ name, in: "path", required: true, schema: { type: "string" } }));
  for (const name of pathParams) delete props[name];
  const bodyless = cap.rest.method === "GET" || cap.rest.method === "DELETE";
  if (bodyless) {
    for (const [name, s] of Object.entries(props)) parameters.push({ name, in: "query", required: required.has(name), schema: s });
  }
  if (cap.scope !== "read") {
    parameters.push({ name: "X-Slipnote-Reason", in: "header", required: false, schema: { type: "string" }, description: "Or 'reason' in the body. Required for writes." });
    parameters.push({ name: "dry_run", in: "query", required: false, schema: { type: "boolean" } });
  }
  if (cap.sideEffect) {
    parameters.push({ name: "Idempotency-Key", in: "header", required: true, schema: { type: "string" } });
  }
  const responses: Record<string, unknown> = {
    "200": { description: "OK", content: { "application/json": { schema: { type: "object" } } } },
    default: { description: "Typed error", content: { "application/json": { schema: { $ref: "#/components/schemas/Error" } } } },
  };
  if (cap.hold) responses["202"] = { description: "Held for confirm", content: { "application/json": { schema: { $ref: "#/components/schemas/Held" } } } };
  return {
    operationId: cap.tool,
    summary: cap.title,
    description: cap.description,
    tags: [cap.area],
    "x-scope": cap.scope,
    "x-mcp-tool": cap.tool,
    "x-capability": cap.name,
    ...(cap.hold ? { "x-held-for-agents": true } : {}),
    ...(cap.sideEffect ? { "x-idempotency-key": "required" } : {}),
    "x-annotations": cap.annotations,
    parameters,
    ...(bodyless
      ? {}
      : {
          requestBody: {
            required: required.size > 0,
            content: {
              "application/json": {
                schema: {
                  type: "object",
                  properties: { ...props, ...(cap.scope !== "read" ? { reason: { type: "string" }, dry_run: { type: "boolean" } } : {}) },
                  required: [...required].filter((r) => !pathParams.includes(r)),
                },
              },
            },
          },
        }),
    responses,
  };
}
