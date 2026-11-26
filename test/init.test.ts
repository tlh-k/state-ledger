import { describe, it, expect } from "vitest";
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { init, upsertBlock } from "../src/init.js";
import { MARK_START } from "../src/instructions.js";

const tmp = () => mkdtempSync(join(tmpdir(), "sli-"));

describe("init", () => {
  it("cursor: merges mcp.json without dropping other servers", () => {
    const p = tmp();
    mkdirSync(join(p, ".cursor"));
    writeFileSync(join(p, ".cursor", "mcp.json"), JSON.stringify({ mcpServers: { other: { command: "x" } } }));
    init({ client: "cursor", projectDir: p });
    const cfg = JSON.parse(readFileSync(join(p, ".cursor", "mcp.json"), "utf8"));
    expect(Object.keys(cfg.mcpServers)).toEqual(["other", "state-ledger"]);
    expect(readFileSync(join(p, ".cursor", "rules", "state-ledger.mdc"), "utf8")).toMatch(/alwaysApply: true/);
  });

  it("codex: writes config.toml once and AGENTS.md block idempotently", () => {
    const p = tmp();
    const h = tmp();
    writeFileSync(join(p, "AGENTS.md"), "# Project\n\nexisting rules\n");
    init({ client: "codex", projectDir: p, homeDir: h });
    init({ client: "codex", projectDir: p, homeDir: h });
    const toml = readFileSync(join(h, ".codex", "config.toml"), "utf8");
    expect(toml.match(/\[mcp_servers\.state-ledger\]/g)).toHaveLength(1);
    const agents = readFileSync(join(p, "AGENTS.md"), "utf8");
    expect(agents).toContain("existing rules");
    expect(agents.split(MARK_START)).toHaveLength(2);
  });

  it("upsertBlock replaces an existing block in place", () => {
    const once = upsertBlock("a\n", "v1");
    const twice = upsertBlock(once + "\ntail\n", "v2");
    expect(twice).toContain("v2");
    expect(twice).not.toContain("v1");
    expect(twice).toContain("tail");
  });
});

describe("init: hook-capable clients", () => {
  // A stand-in for the running bundle that init copies to ~/.state-ledger/.
  const fakeBundle = () => {
    const f = join(tmp(), "state-ledger.mjs");
    writeFileSync(f, "// bundle");
    return f;
  };
  const json = (p: string) => JSON.parse(readFileSync(p, "utf8"));

  it("gemini: user settings get MCP + 4 hooks on a local bundle copy, merged and idempotent", () => {
    const p = tmp();
    const h = tmp();
    mkdirSync(join(h, ".gemini"));
    writeFileSync(join(h, ".gemini", "settings.json"), JSON.stringify({ theme: "dark", hooks: { SessionStart: [{ hooks: [{ type: "command", command: "other" }] }] } }));
    const opts = { client: "gemini" as const, projectDir: p, homeDir: h, bundleSource: fakeBundle() };
    init(opts);
    init(opts);
    const bundle = join(h, ".state-ledger", "state-ledger.mjs");
    expect(readFileSync(bundle, "utf8")).toBe("// bundle");
    const cfg = json(join(h, ".gemini", "settings.json"));
    expect(cfg.theme).toBe("dark");
    expect(cfg.mcpServers["state-ledger"]).toEqual({ command: "node", args: [bundle, "serve"] });
    expect(Object.keys(cfg.hooks).sort()).toEqual(["AfterTool", "BeforeAgent", "PreCompress", "SessionStart"]);
    expect(cfg.hooks.SessionStart).toHaveLength(2); // the user's hook is kept, ours is not duplicated
    expect(cfg.hooks.PreCompress[0].hooks[0].command).toBe(`node "${bundle}" hook pre-compact --client gemini`);
    expect(readFileSync(join(p, "GEMINI.md"), "utf8")).toContain(MARK_START);
  });

  it("copilot: CLI MCP + user hooks on the local bundle, VS Code MCP via npx, instructions block", () => {
    const p = tmp();
    const h = tmp();
    init({ client: "copilot", projectDir: p, homeDir: h, bundleSource: fakeBundle() });
    const bundle = join(h, ".state-ledger", "state-ledger.mjs");
    expect(json(join(h, ".copilot", "mcp-config.json")).mcpServers["state-ledger"]).toEqual({
      type: "local", command: "node", args: [bundle, "serve"], tools: ["*"],
    });
    const hooks = json(join(h, ".copilot", "hooks", "state-ledger.json"));
    expect(hooks.version).toBe(1);
    expect(Object.keys(hooks.hooks).sort()).toEqual(["postToolUse", "preCompact", "sessionStart"]);
    expect(hooks.hooks.sessionStart[0].bash).toBe(`node "${bundle}" hook session-start --client copilot`);
    expect(json(join(p, ".vscode", "mcp.json")).servers["state-ledger"]).toEqual({
      type: "stdio", command: "npx", args: ["-y", "github:tlh-k/state-ledger", "serve"],
    });
    expect(readFileSync(join(p, ".github", "copilot-instructions.md"), "utf8")).toContain(MARK_START);
  });

  it("antigravity: installs the same plugin files the repo ships", () => {
    const h = tmp();
    const bundle = fakeBundle();
    init({ client: "antigravity", projectDir: tmp(), homeDir: h, bundleSource: bundle });
    const dest = join(h, ".gemini", "config", "plugins", "state-ledger");
    const repo = join(__dirname, "..");
    for (const f of [".antigravity-plugin/plugin.json", "hooks.json", "mcp_config.json", "rules/AGENTS.md"]) {
      expect(readFileSync(join(dest, f), "utf8"), f).toBe(readFileSync(join(repo, f), "utf8"));
    }
    expect(readFileSync(join(dest, "dist", "state-ledger.mjs"), "utf8")).toBe("// bundle");
  });

  it("antigravity: also installs the skill shipped next to the bundle", () => {
    const h = tmp();
    init({ client: "antigravity", projectDir: tmp(), homeDir: h, bundleSource: fakeBundle(), packageRoot: join(__dirname, "..") });
    const skill = join(h, ".gemini", "config", "plugins", "state-ledger", "skills", "state-ledger", "SKILL.md");
    expect(readFileSync(skill, "utf8")).toBe(readFileSync(join(__dirname, "..", "skills", "state-ledger", "SKILL.md"), "utf8"));
  });

  it("gemini: removes only our hook from a shared group, keeping the user's hooks in it", () => {
    const p = tmp();
    const h = tmp();
    mkdirSync(join(h, ".gemini"));
    const mine = { type: "command", command: "mine" };
    const old = { type: "command", name: "state-ledger", command: "old" };
    writeFileSync(join(h, ".gemini", "settings.json"), JSON.stringify({ hooks: { AfterTool: [{ matcher: "x", hooks: [mine, old] }] } }));
    init({ client: "gemini", projectDir: p, homeDir: h, bundleSource: fakeBundle() });
    const groups = json(join(h, ".gemini", "settings.json")).hooks.AfterTool;
    expect(groups[0]).toEqual({ matcher: "x", hooks: [mine] });
    expect(groups).toHaveLength(2);
  });

  it("copilot: a commented .vscode/mcp.json is left alone with a hint instead of failing", () => {
    const p = tmp();
    mkdirSync(join(p, ".vscode"));
    const jsonc = '{\n  // my servers\n  "servers": {}\n}\n';
    writeFileSync(join(p, ".vscode", "mcp.json"), jsonc);
    const log = init({ client: "copilot", projectDir: p, homeDir: tmp(), bundleSource: fakeBundle() });
    expect(readFileSync(join(p, ".vscode", "mcp.json"), "utf8")).toBe(jsonc);
    expect(log.join("\n")).toMatch(/add this server to .*mcp\.json/i);
  });

  it("copilot: hooks carry a powershell command for Windows", () => {
    const h = tmp();
    init({ client: "copilot", projectDir: tmp(), homeDir: h, bundleSource: fakeBundle() });
    const hook = json(join(h, ".copilot", "hooks", "state-ledger.json")).hooks.sessionStart[0];
    expect(hook.powershell).toBe(hook.bash);
  });
});
