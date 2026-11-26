import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { antigravityPluginFiles } from "./antigravity.js";
import { MARK_END, MARK_START, RULES_BLOCK } from "./instructions.js";

export const CLIENTS = ["claude", "cursor", "cline", "codex", "gemini", "copilot", "antigravity"] as const;
export type Client = (typeof CLIENTS)[number];

export const NPX_COMMAND = { command: "npx", args: ["-y", "github:tlh-k/state-ledger", "serve"] };

export interface InitOptions {
  client: Client;
  projectDir: string;
  homeDir?: string;
  /** The bundle to install locally (default: the running bundle, dist/state-ledger.mjs). */
  bundleSource?: string;
  /** Package root holding skills/ (default: the directory above the running bundle). */
  packageRoot?: string;
}

type Json = Record<string, unknown>;
const isObject = (v: unknown): v is Json => typeof v === "object" && v !== null && !Array.isArray(v);
const asObject = (v: unknown): Json => (isObject(v) ? v : {});
const asArray = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);

/** Read a JSON config; a missing or empty file is {}; undefined if it is not plain JSON (e.g. JSONC). */
function readJson(path: string): Json | undefined {
  if (!existsSync(path)) return {};
  const text = readFileSync(path, "utf8");
  if (!text.trim()) return {};
  try {
    return asObject(JSON.parse(text));
  } catch {
    return undefined;
  }
}

/** Read a JSON config we must merge into, failing loudly rather than overwriting it. */
function readJsonStrict(path: string): Json {
  const cfg = readJson(path);
  if (!cfg) throw new Error(`${path} is not valid JSON; fix or remove it and re-run`);
  return cfg;
}

function write(path: string, content: string, log: string[]): void {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, content);
  log.push(`wrote ${path}`);
}

const writeJson = (path: string, v: unknown, log: string[]) => write(path, JSON.stringify(v, null, 2) + "\n", log);

/** Insert or replace the marker-delimited rules block (idempotent). */
export function upsertBlock(existing: string, block: string): string {
  const wrapped = `${MARK_START}\n${block.trim()}\n${MARK_END}`;
  const s = existing.indexOf(MARK_START);
  const e = existing.indexOf(MARK_END);
  if (s >= 0 && e > s) return existing.slice(0, s) + wrapped + existing.slice(e + MARK_END.length);
  return (existing.trimEnd() ? existing.trimEnd() + "\n\n" : "") + wrapped + "\n";
}

/** Upsert the rules block into a markdown file. */
function writeRules(path: string, log: string[]): void {
  write(path, upsertBlock(existsSync(path) ? readFileSync(path, "utf8") : "", RULES_BLOCK), log);
}

/** Set servers[key]["state-ledger"] in a JSON config, keeping everything else. */
function mergeServer(path: string, key: "mcpServers" | "servers", server: Json, log: string[]): void {
  const cfg = readJsonStrict(path);
  cfg[key] = { ...asObject(cfg[key]), "state-ledger": server };
  writeJson(path, cfg, log);
}

function bundlePath(opts: InitOptions): string {
  const src = opts.bundleSource ?? fileURLToPath(import.meta.url);
  if (!src.endsWith(".mjs")) throw new Error("init must run from the built bundle (npx -y github:tlh-k/state-ledger init …)");
  return src;
}

/**
 * Copy the bundle to ~/.state-ledger/ so per-tool-call hooks start fast and offline
 * (no npx resolution each call). Re-run init to update it.
 */
function installBundle(home: string, opts: InitOptions, log: string[]): string {
  const dest = join(home, ".state-ledger", "state-ledger.mjs");
  mkdirSync(dirname(dest), { recursive: true });
  copyFileSync(bundlePath(opts), dest);
  log.push(`installed ${dest}`);
  return dest;
}

const hookCommand = (bundle: string, event: string, client: string) => `node "${bundle}" hook ${event} --client ${client}`;

/** Replace our hook in a Gemini event's groups, keeping the user's hooks (even in shared groups). */
function withGeminiHook(groups: unknown, command: string): unknown[] {
  const ours = (h: unknown) => isObject(h) && h.name === "state-ledger";
  const kept = asArray(groups)
    .map((g) => (isObject(g) ? { ...g, hooks: asArray(g.hooks).filter((h) => !ours(h)) } : g))
    .filter((g) => !isObject(g) || asArray(g.hooks).length > 0);
  return [...kept, { hooks: [{ type: "command", name: "state-ledger", command, timeout: 10000 }] }];
}

export function init(opts: InitOptions): string[] {
  const log: string[] = [];
  const home = opts.homeDir ?? homedir();
  const p = opts.projectDir;
  switch (opts.client) {
    case "claude":
      log.push(
        "Claude Code uses the plugin (skill + hooks + MCP in one):",
        "  /plugin marketplace add tlh-k/state-ledger",
        "  /plugin install state-ledger@state-ledger",
      );
      break;
    case "cursor": {
      mergeServer(join(p, ".cursor", "mcp.json"), "mcpServers", NPX_COMMAND, log);
      const mdc = `---\ndescription: State ledger rules (compaction-proof decisions)\nalwaysApply: true\n---\n\n${RULES_BLOCK}`;
      write(join(p, ".cursor", "rules", "state-ledger.mdc"), mdc, log);
      break;
    }
    case "cline": {
      write(join(p, ".clinerules", "state-ledger.md"), RULES_BLOCK, log);
      log.push(
        "Add this server in Cline → MCP Servers → Configure (cline_mcp_settings.json):",
        JSON.stringify({ mcpServers: { "state-ledger": NPX_COMMAND } }, null, 2),
      );
      break;
    }
    case "gemini": {
      const bundle = installBundle(home, opts, log);
      const path = join(home, ".gemini", "settings.json");
      const cfg = readJsonStrict(path);
      cfg.mcpServers = { ...asObject(cfg.mcpServers), "state-ledger": { command: "node", args: [bundle, "serve"] } };
      const hooks = asObject(cfg.hooks);
      const events = { SessionStart: "session-start", PreCompress: "pre-compact", BeforeAgent: "before-agent", AfterTool: "post-tool-use" };
      for (const [name, event] of Object.entries(events)) hooks[name] = withGeminiHook(hooks[name], hookCommand(bundle, event, "gemini"));
      cfg.hooks = hooks;
      writeJson(path, cfg, log);
      writeRules(join(p, "GEMINI.md"), log);
      break;
    }
    case "copilot": {
      const bundle = installBundle(home, opts, log);
      mergeServer(join(home, ".copilot", "mcp-config.json"), "mcpServers", { type: "local", command: "node", args: [bundle, "serve"], tools: ["*"] }, log);
      const hook = (event: string) => {
        const cmd = hookCommand(bundle, event, "copilot");
        return [{ type: "command", bash: cmd, powershell: cmd, timeoutSec: 10 }];
      };
      writeJson(
        join(home, ".copilot", "hooks", "state-ledger.json"),
        { version: 1, hooks: { sessionStart: hook("session-start"), preCompact: hook("pre-compact"), postToolUse: hook("post-tool-use") } },
        log,
      );
      // Project file may be committed: use the portable npx command, not a personal path.
      const vscode = join(p, ".vscode", "mcp.json");
      const server = { type: "stdio", ...NPX_COMMAND };
      if (readJson(vscode)) mergeServer(vscode, "servers", server, log);
      else log.push(`add this server to ${vscode} under "servers" (the file has comments, so it was not edited):`, JSON.stringify({ "state-ledger": server }, null, 2));
      writeRules(join(p, ".github", "copilot-instructions.md"), log);
      break;
    }
    case "antigravity": {
      const dest = join(home, ".gemini", "config", "plugins", "state-ledger");
      const bundle = bundlePath(opts);
      for (const [rel, content] of Object.entries(antigravityPluginFiles())) write(join(dest, rel), content, log);
      mkdirSync(join(dest, "dist"), { recursive: true });
      copyFileSync(bundle, join(dest, "dist", "state-ledger.mjs"));
      const skill = join(opts.packageRoot ?? join(dirname(bundle), ".."), "skills", "state-ledger", "SKILL.md");
      if (existsSync(skill)) write(join(dest, "skills", "state-ledger", "SKILL.md"), readFileSync(skill, "utf8"), log);
      log.push(`installed plugin ${dest} (restart Antigravity to load it)`);
      break;
    }
    case "codex": {
      const toml = join(home, ".codex", "config.toml");
      const cur = existsSync(toml) ? readFileSync(toml, "utf8") : "";
      if (!cur.includes("[mcp_servers.state-ledger]")) {
        const section = `[mcp_servers.state-ledger]\ncommand = "npx"\nargs = ["-y", "github:tlh-k/state-ledger", "serve"]\n`;
        write(toml, (cur.trimEnd() ? cur.trimEnd() + "\n\n" : "") + section, log);
      } else {
        log.push(`${toml} already has state-ledger`);
      }
      writeRules(join(p, "AGENTS.md"), log);
      break;
    }
  }
  return log;
}
