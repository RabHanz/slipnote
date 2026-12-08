/** Rewrite the generated part of README.md from the code: `npm run readme`. */
import { readFileSync, writeFileSync } from "node:fs";
import { withReadmeBlock } from "@/lib/readme-block";

const path = new URL("../README.md", import.meta.url);
const before = readFileSync(path, "utf8");
const after = withReadmeBlock(before);
if (after !== before) writeFileSync(path, after);
console.log(after === before ? "README.md is current." : "README.md updated from the code.");
