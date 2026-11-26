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

  it("injects a header plus exactly the ledger_get_state block, for every source", () => {
    const T0 = new Date("2026-11-26T12:00:00Z");
    const write = { now: () => T0 };
    const read = { now: () => new Date(T0.getTime() + 5 * 60_000) };
    // same fixture as the golden test in tools.test.ts (which pins the literal block)
    callTool("ledger_record_event", { kind: "goal", text: "Ödeme webhook'unu idempotent yap" }, root, env, write);
    callTool("ledger_record_event", { kind: "decision", text: "Stripe event.id ile dedupe", ref: "src/webhook.ts" }, root, env, write);
    callTool("ledger_record_event", { kind: "rejected", text: "Redis SETNX", reason: "test ortamında | Redis yok" }, root, env, write);
    callTool("ledger_record_event", { kind: "verified", text: "token doğrulama çalışıyor", ref: "src/auth.ts:42" }, root, env, write);
    callTool("ledger_record_event", { kind: "file", text: "src/webhook.ts", ref: "handleEvent" }, root, env, write);
    callTool("ledger_record_event", { kind: "blocker", text: "Prod secret\nbekleniyor" }, root, env, write);
    const block = callTool("ledger_get_state", {}, root, env, read).text;
    expect(block.startsWith("<state-ledger branch=default last_write=5m>\ngoal: Ödeme")).toBe(true);
    for (const source of ["startup", "resume", "clear", "compact", "fork"]) {
      const out = JSON.parse(runHook("session-start", { ...base(), source }, env, read));
      expect(out.hookSpecificOutput.hookEventName).toBe("SessionStart");
      const [header, ...rest] = (out.hookSpecificOutput.additionalContext as string).split("\n");
      expect(header).toMatch(/new_task=true/);
      expect(rest.join("\n")).toBe(block);
    }
  });
});

describe("pre-compact hook", () => {
  it("prunes and instructs the summarizer only when the ledger has content", () => {
    expect(runHook("pre-compact", { ...base(), trigger: "auto" }, env)).toBe("");
    for (let i = 0; i < 20; i++) callTool("ledger_record_event", { kind: "verified", text: "x".repeat(190) }, root, env);
    expect(runHook("pre-compact", { ...base(), trigger: "manual" }, env)).toMatch(/Do not restate/);
    // the prune is permanent: the handoff tool has nothing left to archive
    const handoff = callTool("ledger_prepare_handoff", {}, root, env);
    expect(handoff.isError).toBe(false);
    expect(handoff.text).toMatch(/^<state-ledger /);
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
    const e = { ...env, STATE_LEDGER_REMIND_EVERY: "3" };
    expect(runHook("post-tool-use", ev("Bash"), e)).toBe("");
    expect(runHook("post-tool-use", ev("Bash"), e)).toBe("");
    expect(runHook("post-tool-use", ev("mcp__plugin_state-ledger_state-ledger__ledger_record_event"), e)).toBe("");
    expect(runHook("post-tool-use", ev("Bash"), e)).toBe("");
    expect(runHook("post-tool-use", ev("Bash"), e)).toBe("");
    expect(runHook("post-tool-use", ev("Bash"), e)).not.toBe("");
  });

  it("is disabled with 0", () => {
    const e = { ...env, STATE_LEDGER_REMIND_EVERY: "0" };
    for (let i = 0; i < 5; i++) expect(runHook("post-tool-use", ev("Bash"), e)).toBe("");
  });
});
