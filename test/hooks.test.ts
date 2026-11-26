import { describe, it, expect, beforeEach } from "vitest";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { runHook } from "../src/hooks.js";
import { callTool } from "../src/tools.js";

let root: string;
let env: NodeJS.ProcessEnv;

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "slh-"));
  env = { STATE_LEDGER_ROOT: root };
});

const base = () => ({ session_id: "s1", cwd: root });

describe("session-start hook", () => {
  it("prints nothing for an empty ledger", () => {
    expect(runHook("session-start", { ...base(), source: "startup" }, env)).toBe("");
  });

  it("injects a header plus the exact wire block as additionalContext, for every source", () => {
    const T0 = new Date("2026-11-26T12:00:00Z");
    const clock = { now: () => T0 };
    callTool("ledger_record_event", { kind: "goal", text: "ship v1" }, root, env, clock);
    callTool("ledger_record_event", { kind: "rejected", text: "a|b", reason: "x\ny" }, root, env, clock);
    const later = { now: () => new Date(T0.getTime() + 5 * 60_000) };
    const expectedBlock = [
      "<state-ledger branch=default last_write=5m>",
      "goal: ship v1",
      "rejected id|approach|reason|ref",
      "R1|a\\|b|x\\ny|",
      "</state-ledger>",
    ].join("\n");
    for (const source of ["startup", "resume", "clear", "compact", "fork"]) {
      const out = JSON.parse(runHook("session-start", { ...base(), source }, env, later));
      expect(out.hookSpecificOutput.hookEventName).toBe("SessionStart");
      const ctx: string = out.hookSpecificOutput.additionalContext;
      expect(ctx.split("\n")[0]).toMatch(/new_task=true/);
      expect(ctx.split("\n").slice(1).join("\n")).toBe(expectedBlock);
    }
  });
});

describe("pre-compact hook", () => {
  it("prunes and instructs the summarizer only when the ledger has content", () => {
    expect(runHook("pre-compact", { ...base(), trigger: "auto" }, env)).toBe("");
    for (let i = 0; i < 20; i++) callTool("ledger_record_event", { kind: "verified", text: "x".repeat(190) }, root, env);
    expect(runHook("pre-compact", { ...base(), trigger: "manual" }, env)).toMatch(/Do not restate/);
    // the prune is permanent: the handoff tool has nothing left to archive
    expect(callTool("ledger_prepare_handoff", {}, root, env).text).not.toMatch(/^archived/);
  });
});

describe("post-tool-use hook", () => {
  const ev = (tool_name: string) => ({ ...base(), tool_name, tool_input: {}, tool_response: {} });

  it("reminds once after N calls without a ledger write, then resets", () => {
    const e = { ...env, STATE_LEDGER_REMIND_EVERY: "3" };
    expect(runHook("post-tool-use", ev("Bash"), e)).toBe("");
    expect(runHook("post-tool-use", ev("Edit"), e)).toBe("");
    const out = JSON.parse(runHook("post-tool-use", ev("Read"), e));
    expect(out.hookSpecificOutput.additionalContext).toMatch(/ledger_record_event/);
    expect(runHook("post-tool-use", ev("Bash"), e)).toBe("");
  });

  it("resets the counter on a ledger write", () => {
    const e = { ...env, STATE_LEDGER_REMIND_EVERY: "2" };
    runHook("post-tool-use", ev("Bash"), e);
    runHook("post-tool-use", ev("mcp__plugin_state-ledger_state-ledger__ledger_record_event"), e);
    expect(runHook("post-tool-use", ev("Bash"), e)).toBe("");
  });

  it("is disabled with 0", () => {
    const e = { ...env, STATE_LEDGER_REMIND_EVERY: "0" };
    for (let i = 0; i < 5; i++) expect(runHook("post-tool-use", ev("Bash"), e)).toBe("");
  });
});
