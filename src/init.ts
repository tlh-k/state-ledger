import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { MARK_END, MARK_START, RULES_BLOCK } from "./instructions.js";

export const CLIENTS = ["claude", "cursor", "cline", "codex"] as const;
export type Client = (typeof CLIENTS)[number];

export const NPX_COMMAND = { command: "npx", args: ["-y", "github:tlh-k/state-ledger", "serve"] };

export interface InitOptions {
  client: Client;
  projectDir: string;
  homeDir?: string;
}

function write(path: string, content: string, log: string[]): void {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, content);
  log.push(`wrote ${path}`);
}

/** Insert or replace the marker-delimited rules block (idempotent). */
export function upsertBlock(existing: string, block: string): string {
  const wrapped = `${MARK_START}\n${block.trim()}\n${MARK_END}`;
  const s = existing.indexOf(MARK_START);
  const e = existing.indexOf(MARK_END);
  if (s >= 0 && e > s) return existing.slice(0, s) + wrapped + existing.slice(e + MARK_END.length);
  return (existing.trimEnd() ? existing.trimEnd() + "\n\n" : "") + wrapped + "\n";
}

function mergeMcpJson(path: string, log: string[]): void {
  let cfg: { mcpServers?: Record<string, unknown> } = {};
  if (existsSync(path)) {
    try {
      cfg = JSON.parse(readFileSync(path, "utf8"));
    } catch {
      throw new Error(`${path} is not valid JSON; fix or remove it and re-run`);
    }
  }
  cfg.mcpServers = { ...(cfg.mcpServers ?? {}), "state-ledger": NPX_COMMAND };
  write(path, JSON.stringify(cfg, null, 2) + "\n", log);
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
      mergeMcpJson(join(p, ".cursor", "mcp.json"), log);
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
    case "codex": {
      const toml = join(home, ".codex", "config.toml");
      const cur = existsSync(toml) ? readFileSync(toml, "utf8") : "";
      if (!cur.includes("[mcp_servers.state-ledger]")) {
        const section = `[mcp_servers.state-ledger]\ncommand = "npx"\nargs = ["-y", "github:tlh-k/state-ledger", "serve"]\n`;
        write(toml, (cur.trimEnd() ? cur.trimEnd() + "\n\n" : "") + section, log);
      } else {
        log.push(`${toml} already has state-ledger`);
      }
      const agents = join(p, "AGENTS.md");
      write(agents, upsertBlock(existsSync(agents) ? readFileSync(agents, "utf8") : "", RULES_BLOCK), log);
      break;
    }
  }
  return log;
}
