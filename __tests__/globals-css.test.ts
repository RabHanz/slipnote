import { readFileSync } from "node:fs";
import path from "node:path";
import postcss, { type ChildNode } from "postcss";
import { describe, expect, it } from "vitest";

// Every declaration with the at-rules and selector it sits under, whitespace
// normalised and sorted: comments and order of rules don't change rendering
// here (no two rules set the same property on the same selector).
function declarations(css: string): string[] {
  const out: string[] = [];
  const walk = (nodes: ChildNode[], context: string[]) => {
    for (const node of nodes) {
      if (node.type === "atrule") {
        const at = `@${node.name} ${node.params}`.replace(/\s+/g, " ").trim();
        if (!node.nodes) out.push(at);
        else walk(node.nodes, [...context, at]);
      } else if (node.type === "rule") {
        const selector = node.selectors.map((s) => s.trim()).sort().join(", ");
        walk(node.nodes, [...context, selector]);
      } else if (node.type === "decl") {
        out.push(`${context.join(" > ")} { ${node.prop}: ${node.value.replace(/\s+/g, " ")}${node.important ? " !important" : ""} }`);
      }
    }
  };
  walk(postcss.parse(css).nodes, []);
  return out.sort();
}

const css = readFileSync(path.join(__dirname, "../app/globals.css"), "utf8");

describe("globals.css", () => {
  it("keeps every declaration", () => {
    expect(declarations(css)).toMatchSnapshot();
  });
});
