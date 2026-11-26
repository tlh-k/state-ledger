import { describe, it, expect, beforeEach } from "vitest";
import { mkdtempSync, writeFileSync, mkdirSync } from "node:fs";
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

describe("tools", () => {
  it("records and reads state through the tool layer", () => {
    expect(callTool("ledger_get_state", {}, root, env).text).toBe("ledger: empty");
    const r = callTool("ledger_record_event", { kind: "decision", text: "use JSON" }, root, env);
    expect(r).toEqual({ text: "ok D1", isError: false });
    expect(callTool("ledger_get_state", {}, root, env).text).toContain("D1|use JSON|");
  });

  it("returns isError on validation failure", () => {
    const r = callTool("ledger_record_event", { kind: "rejected", text: "x" }, root, env);
    expect(r.isError).toBe(true);
    expect(r.text).toMatch(/reason/);
  });

  it("returns ledger busy on lock timeout", () => {
    mkdirSync(join(root, ".state-ledger"), { recursive: true });
    writeFileSync(join(root, ".state-ledger", "default.lock"), "1");
    const r = callTool("ledger_record_event", { kind: "decision", text: "x" }, root, { ...env, STATE_LEDGER_LOCK_WAIT_MS: "50" });
    expect(r.isError).toBe(true);
    expect(r.text).toMatch(/ledger busy/);
  });
});

describe("session-start hook", () => {
  it("prints nothing for an empty ledger", () => {
    expect(runHook("session-start", { ...base(), source: "startup" }, env)).toBe("");
  });

  it("injects the block as additionalContext", () => {
    callTool("ledger_record_event", { kind: "goal", text: "ship v1" }, root, env);
    const out = JSON.parse(runHook("session-start", { ...base(), source: "compact" }, env));
    expect(out.hookSpecificOutput.hookEventName).toBe("SessionStart");
    expect(out.hookSpecificOutput.additionalContext).toContain("goal: ship v1");
  });
});

describe("pre-compact hook", () => {
  it("prunes and instructs the summarizer only when the ledger has content", () => {
    expect(runHook("pre-compact", { ...base(), trigger: "auto" }, env)).toBe("");
    callTool("ledger_record_event", { kind: "rejected", text: "a", reason: "b" }, root, env);
    expect(runHook("pre-compact", { ...base(), trigger: "auto" }, env)).toMatch(/Do not restate/);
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
