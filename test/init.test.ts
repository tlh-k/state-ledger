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
