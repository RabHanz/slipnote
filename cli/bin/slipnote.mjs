#!/usr/bin/env node
// Slipnote CLI. No dependencies: every command is an MCP tool call to your Slipnote's /mcp,
// so the CLI has exactly the tools the app has, generated from the same registry.
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync, chmodSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { createInterface } from "node:readline";

const CONFIG = join(process.env.SLIPNOTE_CONFIG_DIR || join(homedir(), ".config", "slipnote"), "config.json");

function readConfig() {
  const file = existsSync(CONFIG) ? JSON.parse(readFileSync(CONFIG, "utf8")) : {};
  return {
    url: (process.env.SLIPNOTE_URL || file.url || "").replace(/\/$/, ""),
    key: process.env.SLIPNOTE_API_KEY || file.key || "",
  };
}

function need(config) {
  if (!config.url || !config.key) {
    fail("Not signed in. Run: slipnote login --url https://your-slipnote --key sk_slip_…  (make a key in Settings → Agents)");
  }
  return config;
}

function fail(message, code = 1) {
  process.stderr.write(`${message}\n`);
  process.exit(code);
}

function parseFlags(argv) {
  const flags = {};
  const rest = [];
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (!a.startsWith("--")) {
      rest.push(a);
      continue;
    }
    const [name, inline] = a.slice(2).split(/=(.*)/s, 2);
    const value = inline ?? (argv[i + 1] && !argv[i + 1].startsWith("--") ? argv[++i] : "true");
    let parsed = value;
    try {
      parsed = JSON.parse(value);
    } catch {
      /* a plain string */
    }
    const key = name.replace(/-/g, "_");
    flags[key] = key in flags ? [].concat(flags[key], parsed) : parsed;
  }
  return { flags, rest };
}

let sessionId = null;
async function rpc(config, method, params, id = 1) {
  const res = await fetch(`${config.url}/mcp`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Accept: "application/json, text/event-stream",
      Authorization: `Bearer ${config.key}`,
      "X-Slipnote-Client": "Slipnote CLI",
      ...(sessionId ? { "Mcp-Session-Id": sessionId } : {}),
    },
    body: JSON.stringify({ jsonrpc: "2.0", id, method, params }),
  });
  sessionId = res.headers.get("mcp-session-id") || sessionId;
  const body = await res.json().catch(() => null);
  if (!res.ok && !body?.jsonrpc) fail(body?.error ? `${body.error}${body.next_step ? `\n${body.next_step}` : ""}` : `HTTP ${res.status}`);
  if (body.error) fail(body.error.message);
  return body.result;
}

async function tools(config) {
  return (await rpc(config, "tools/list", {})).tools;
}

async function login(flags) {
  const url = String(flags.url || readConfig().url || "").replace(/\/$/, "");
  let key = flags.key ? String(flags.key) : process.env.SLIPNOTE_API_KEY;
  if (!url) fail("Give your Slipnote address: slipnote login --url https://…");
  if (!key) {
    const rl = createInterface({ input: process.stdin, output: process.stderr });
    key = await new Promise((r) => rl.question("API key (Settings → Agents): ", (a) => (rl.close(), r(a.trim()))));
  }
  const list = await tools({ url, key });
  mkdirSync(dirname(CONFIG), { recursive: true });
  writeFileSync(CONFIG, JSON.stringify({ url, key }, null, 2));
  chmodSync(CONFIG, 0o600);
  console.log(`Signed in to ${url}. ${list.length} tools available. Next: slipnote init`);
}

function has(bin) {
  try {
    execFileSync(process.platform === "win32" ? "where" : "which", [bin], { stdio: "ignore" });
    return true;
  } catch {
    return false;
  }
}

function writeJson(file, update) {
  const current = existsSync(file) ? JSON.parse(readFileSync(file, "utf8")) : {};
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, JSON.stringify(update(current), null, 2));
}

/** Register the Slipnote MCP server in Claude Code, Cursor and Codex. */
async function init(flags) {
  const config = need(readConfig());
  const all = !flags.claude && !flags.cursor && !flags.codex;
  const done = [];
  const mcpUrl = `${config.url}/mcp`;
  if (flags.claude || (all && has("claude"))) {
    try {
      execFileSync("claude", ["mcp", "remove", "--scope", "user", "slipnote"], { stdio: "ignore" });
    } catch {
      /* not there yet */
    }
    execFileSync("claude", ["mcp", "add", "--transport", "http", "--scope", "user", "slipnote", mcpUrl, "--header", `Authorization: Bearer ${config.key}`], {
      stdio: "inherit",
    });
    done.push("Claude Code");
  }
  if (flags.cursor || (all && existsSync(join(homedir(), ".cursor")))) {
    writeJson(join(homedir(), ".cursor", "mcp.json"), (c) => ({
      ...c,
      mcpServers: { ...(c.mcpServers || {}), slipnote: { url: mcpUrl, headers: { Authorization: `Bearer ${config.key}` } } },
    }));
    done.push("Cursor");
  }
  if (flags.codex || (all && existsSync(join(homedir(), ".codex")))) {
    const file = join(homedir(), ".codex", "config.toml");
    const current = existsSync(file) ? readFileSync(file, "utf8") : "";
    const block = `[mcp_servers.slipnote]\ncommand = "npx"\nargs = ["-y", "slipnote", "mcp"]\n`;
    const without = current.replace(/\[mcp_servers\.slipnote\][\s\S]*?(?=\n\[|$)/, "").trimEnd();
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, `${without ? `${without}\n\n` : ""}${block}`);
    done.push("Codex");
  }
  if (done.length === 0) fail("Found no Claude Code, Cursor or Codex here. Name one: slipnote init --claude | --cursor | --codex");
  console.log(`Slipnote is now an MCP server in ${done.join(", ")}. Restart the app or start a new session to use it.`);
}

/** stdio ↔ Streamable HTTP, for clients that only speak stdio (Codex, older desktops). */
async function bridge() {
  const config = need(readConfig());
  const rl = createInterface({ input: process.stdin });
  for await (const line of rl) {
    if (!line.trim()) continue;
    const message = JSON.parse(line);
    const res = await fetch(`${config.url}/mcp`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Accept: "application/json, text/event-stream",
        Authorization: `Bearer ${config.key}`,
        ...(sessionId ? { "Mcp-Session-Id": sessionId } : {}),
      },
      body: line,
    });
    sessionId = res.headers.get("mcp-session-id") || sessionId;
    if (res.status === 202) continue;
    const text = await res.text();
    if (!res.ok && message.id !== undefined) {
      process.stdout.write(`${JSON.stringify({ jsonrpc: "2.0", id: message.id, error: { code: -32000, message: text } })}\n`);
    } else if (text) {
      process.stdout.write(`${text.replace(/\n/g, "")}\n`);
    }
  }
}

function help(list) {
  console.log(`slipnote: every Slipnote action from the terminal

  slipnote login --url <https://your-slipnote> --key <sk_slip_…>
  slipnote init [--claude] [--cursor] [--codex]   add the MCP server to your agents
  slipnote tools                                    list every tool
  slipnote <tool> [--field value …] [--json '{…}'] run one (writes need --reason)
  slipnote mcp                                      stdio MCP bridge`);
  if (list) for (const t of list) console.log(`  ${t.name.padEnd(28)} ${t.title}`);
}

async function main() {
  const [command, ...argv] = process.argv.slice(2);
  const { flags } = parseFlags(argv);
  if (!command || command === "help" || command === "--help") return help();
  if (command === "login") return login(flags);
  if (command === "init") return init(flags);
  if (command === "mcp") return bridge();
  const config = need(readConfig());
  const list = await tools(config);
  if (command === "tools") return help(list);
  const tool = list.find((t) => t.name === command || t.name === command.replace(/-/g, "_"));
  if (!tool) fail(`No command "${command}". Run: slipnote tools`);
  const { json, ...rest } = flags;
  const args = { ...(json ? (typeof json === "string" ? JSON.parse(json) : json) : {}), ...rest };
  const result = await rpc(config, "tools/call", { name: tool.name, arguments: args });
  const out = result.structuredContent ?? result.content?.[0]?.text;
  console.log(typeof out === "string" ? out : JSON.stringify(out, null, 2));
  if (result.isError) process.exit(2);
}

main().catch((error) => fail(error instanceof Error ? error.message : String(error)));
