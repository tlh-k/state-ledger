import { describe, it, expect, beforeEach } from "vitest";
import { mkdtempSync, writeFileSync } from "node:fs";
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
      const out = JSON.parse(runHook("session-start", { ...base(), session_id: `s-${source}`, source }, env, read));
      expect(out.hookSpecificOutput.hookEventName).toBe("SessionStart");
      const [header, ...rest] = (out.hookSpecificOutput.additionalContext as string).split("\n");
      expect(header).toMatch(/new_task=true/);
      expect(rest.join("\n")).toBe(block);
    }
  });
});

describe("session-start dedupe", () => {
  const start = (source: string, session_id = "s1") => runHook("session-start", { session_id, cwd: root, source }, env);

  it("does not re-inject an unchanged ledger on resume of the same session", () => {
    callTool("ledger_record_event", { kind: "goal", text: "g" }, root, env);
    expect(start("startup")).not.toBe("");
    expect(start("resume")).toBe("");
    expect(start("resume", "s2")).not.toBe("");
  });

  it("re-injects on resume once the ledger has changed", () => {
    callTool("ledger_record_event", { kind: "goal", text: "g" }, root, env);
    start("startup");
    callTool("ledger_record_event", { kind: "decision", text: "d" }, root, env);
    expect(start("resume")).toContain("D1|d|");
    expect(start("resume")).toBe("");
  });

  it("always injects on startup, even with a reused session id", () => {
    callTool("ledger_record_event", { kind: "goal", text: "g" }, root, env);
    expect(start("startup")).not.toBe("");
    expect(start("startup")).not.toBe("");
  });

  it("still injects when the dedupe record cannot be written", () => {
    callTool("ledger_record_event", { kind: "goal", text: "g" }, root, env);
    // a file where the sessions directory should be makes every dedupe write fail
    writeFileSync(join(root, ".state-ledger", "sessions"), "not a dir");
    expect(start("startup")).toContain("goal: g");
    expect(start("resume")).toContain("goal: g");
  });

  it("never dedupes when the session id is missing", () => {
    callTool("ledger_record_event", { kind: "goal", text: "g" }, root, env);
    const noId = () => runHook("session-start", { cwd: root, source: "startup" }, env);
    expect(noId()).not.toBe("");
    expect(noId()).not.toBe("");
  });

  it("injects into a fork, which arrives with a new session id", () => {
    callTool("ledger_record_event", { kind: "goal", text: "g" }, root, env);
    start("startup", "parent");
    expect(start("fork", "child")).not.toBe("");
  });

  it("always injects after compact and clear, which empty the context", () => {
    callTool("ledger_record_event", { kind: "goal", text: "g" }, root, env);
    start("startup");
    expect(start("compact")).not.toBe("");
    expect(start("compact")).not.toBe("");
    expect(start("clear")).not.toBe("");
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

  it("tells the summarizer which record ids to cite instead of restating them", () => {
    callTool("ledger_record_event", { kind: "goal", text: "g" }, root, env);
    callTool("ledger_record_event", { kind: "decision", text: "use Set" }, root, env);
    callTool("ledger_record_event", { kind: "rejected", text: "Redis SETNX", reason: "no Redis" }, root, env);
    callTool("ledger_record_event", { kind: "blocker", text: "need store" }, root, env);
    const out = runHook("pre-compact", { ...base(), trigger: "auto" }, env);
    expect(out).toContain("D1, R1, B1");
    expect(out).toMatch(/cite them by id/i);
    expect(out).not.toContain("Redis SETNX"); // the instruction itself must not leak record text
  });

  it("omits the citation clause when only a goal is recorded", () => {
    callTool("ledger_record_event", { kind: "goal", text: "g" }, root, env);
    const out = runHook("pre-compact", { ...base(), trigger: "auto" }, env);
    expect(out).toMatch(/Do not restate/);
    expect(out).not.toMatch(/cite them by id/i);
  });

  it("returns the kept ids from the handoff itself", () => {
    for (let i = 0; i < 20; i++) callTool("ledger_record_event", { kind: "verified", text: "x".repeat(190) }, root, env);
    const out = runHook("pre-compact", { ...base(), trigger: "auto" }, env);
    // budget-trimmed ids are archived and must not be cited
    expect(out).not.toMatch(/\bV1\b/);
    expect(out).toMatch(/\bV20\b/);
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
