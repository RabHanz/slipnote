#!/usr/bin/env node
// Set the files one message of a campaign sends, from local paths or URLs.
//   SLIPNOTE_URL=https://slipnote.meliura.com SERVICE_TOKEN=... WORKSPACE_ID=... \
//     node scripts/attach.mjs <automationId> <dm|opening|followup> <path-or-url>... [--button "Send it here"]
// No files after the slot clears that message's list.
import { readFileSync } from "node:fs";
import { basename } from "node:path";

const args = process.argv.slice(2);
const b = args.indexOf("--button");
const buttonLabel = b >= 0 ? args.splice(b, 2)[1] : undefined;
const [automationId, slot, ...items] = args;
const { SERVICE_TOKEN, WORKSPACE_ID } = process.env;
const SLIPNOTE_URL = process.env.SLIPNOTE_URL ?? process.env.OPENREPLY_URL; // the old name is still read
if (!automationId || !slot || !SLIPNOTE_URL || !SERVICE_TOKEN || !WORKSPACE_ID) {
  console.error("usage: SLIPNOTE_URL= SERVICE_TOKEN= WORKSPACE_ID= node scripts/attach.mjs <automationId> <dm|opening|followup> <path-or-url>... [--button label]");
  process.exit(2);
}
const files = items.map((item) =>
  /^https?:\/\//.test(item)
    ? { url: item }
    : { name: basename(item), data_base64: readFileSync(item).toString("base64") }
);
const res = await fetch(`${SLIPNOTE_URL.replace(/\/$/, "")}/api/service/attachments`, {
  method: "POST",
  headers: { "Content-Type": "application/json", Authorization: `Bearer ${SERVICE_TOKEN}` },
  body: JSON.stringify({
    workspace_id: WORKSPACE_ID,
    automation_id: automationId,
    slot,
    files,
    ...(buttonLabel !== undefined ? { button_label: buttonLabel } : {}),
  }),
});
console.log(res.status, JSON.stringify(await res.json(), null, 2));
process.exit(res.ok ? 0 : 1);
