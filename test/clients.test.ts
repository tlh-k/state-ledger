import { describe, it, expect, beforeEach } from "vitest";
import { existsSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { runHook } from "../src/hooks.js";
import { callTool } from "../src/tools.js";

let root: string;
let env: NodeJS.ProcessEnv;
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "slc-"));
  env = { STATE_LEDGER_ROOT: root };
});
const record = () => callTool("ledger_record_event", { kind: "goal", text: "ship it" }, root, env);

describe("gemini hooks", () => {
  const hook = (event: Parameters<typeof runHook>[0], input: object = {}) =>
    runHook(event, { session_id: "g1", cwd: root, ...input }, env, { client: "gemini" });

  it("injects at SessionStart via hookSpecificOutput.additionalContext", () => {
    record();
    const out = JSON.parse(hook("session-start", { source: "startup" }));
    expect(out.hookSpecificOutput.additionalContext).toContain("goal: ship it");
  });

  it("PreCompress prints valid JSON only, then the next BeforeAgent re-injects once", () => {
    record();
    expect(hook("before-agent")).toBe("{}");
    const pre = hook("pre-compact", { trigger: "auto" });
    expect(() => JSON.parse(pre)).not.toThrow();
    const first = JSON.parse(hook("before-agent"));
    expect(first.hookSpecificOutput.hookEventName).toBe("BeforeAgent");
    expect(first.hookSpecificOutput.additionalContext).toContain("goal: ship it");
    expect(hook("before-agent")).toBe("{}");
  });

  it("AfterTool reminder uses additionalContext and resets on a gemini-named ledger tool", () => {
    const e = { ...env, STATE_LEDGER_REMIND_EVERY: "2" };
    const t = (tool_name: string) => runHook("post-tool-use", { session_id: "g1", cwd: root, tool_name }, e, { client: "gemini" });
    expect(t("run_shell_command")).toBe("{}");
    expect(t("mcp_state-ledger_ledger_record_event")).toBe("{}");
    expect(t("read_file")).toBe("{}");
    expect(JSON.parse(t("read_file")).hookSpecificOutput.additionalContext).toMatch(/ledger_record_event/);
  });
});

describe("copilot hooks", () => {
  const hook = (event: Parameters<typeof runHook>[0], input: object = {}) =>
    runHook(event, { sessionId: "c1", cwd: root, ...input }, env, { client: "copilot" });

  it("sessionStart prints a bare {additionalContext}", () => {
    record();
    const out = JSON.parse(hook("session-start", { source: "new" }));
    expect(Object.keys(out)).toEqual(["additionalContext"]);
    expect(out.additionalContext).toContain("goal: ship it");
  });

  it("preCompact is silent, then the next postToolUse re-injects once", () => {
    record();
    expect(hook("pre-compact", { trigger: "auto" })).toBe("");
    const out = JSON.parse(hook("post-tool-use", { toolName: "bash" }));
    expect(out.additionalContext).toContain("goal: ship it");
    expect(hook("post-tool-use", { toolName: "bash" })).toBe("");
  });

  it("reads camelCase toolName for the reminder reset", () => {
    const e = { ...env, STATE_LEDGER_REMIND_EVERY: "2" };
    const t = (toolName: string) => runHook("post-tool-use", { sessionId: "c1", cwd: root, toolName }, e, { client: "copilot" });
    expect(t("bash")).toBe("");
    expect(t("state-ledger-ledger_record_event")).toBe("");
    expect(t("bash")).toBe("");
    expect(JSON.parse(t("bash")).additionalContext).toMatch(/ledger_record_event/);
  });
});

describe("claude stays unchanged", () => {
  it("is the default client and pre-compact still returns the plain summarizer instruction", () => {
    record();
    expect(runHook("pre-compact", { session_id: "x", cwd: root }, env)).toMatch(/^A structured state ledger/);
  });
});

describe("antigravity hooks", () => {
  const base = () => ({ conversationId: "a1", workspacePaths: [root] });
  const hook = (event: Parameters<typeof runHook>[0], input: object = {}) =>
    runHook(event, { ...base(), ...input }, env, { client: "antigravity" });

  it("SessionStart injects a nested systemMessage step, using workspacePaths for the ledger", () => {
    record();
    const out = JSON.parse(hook("session-start"));
    expect(out.injectSteps).toHaveLength(1);
    expect(out.injectSteps[0].systemMessage.systemMessage).toContain("goal: ship it");
  });

  it("always prints a JSON object, even when there is nothing to inject", () => {
    expect(hook("session-start")).toBe("{}");
    expect(hook("post-tool-use", { toolCall: { name: "view_file" } })).toBe("{}");
    expect(hook("pre-invocation", { initialNumSteps: 3 })).toBe("{}");
  });

  it("re-injects once when initialNumSteps drops (a compaction checkpoint)", () => {
    record();
    expect(hook("pre-invocation", { initialNumSteps: 10 })).toBe("{}");
    expect(hook("pre-invocation", { initialNumSteps: 14 })).toBe("{}");
    const after = JSON.parse(hook("pre-invocation", { initialNumSteps: 4 }));
    expect(after.injectSteps[0].systemMessage.systemMessage).toContain("goal: ship it");
    expect(hook("pre-invocation", { initialNumSteps: 6 })).toBe("{}");
  });

  it("reads the tool name from toolCall.name for the reminder reset", () => {
    const e = { ...env, STATE_LEDGER_REMIND_EVERY: "2" };
    const t = (name: string) => runHook("post-tool-use", { ...base(), toolCall: { name } }, e, { client: "antigravity" });
    expect(t("run_command")).toBe("{}");
    expect(t("state-ledger_state-ledger_ledger_record_event")).toBe("{}");
    expect(t("view_file")).toBe("{}");
    expect(JSON.parse(t("view_file")).injectSteps[0].systemMessage.systemMessage).toMatch(/ledger_record_event/);
  });
});

describe("review fixes", () => {
  it("gemini prints {} when there is nothing to inject (stdout must be JSON)", () => {
    const g = (event: Parameters<typeof runHook>[0]) => runHook(event, { session_id: "g", cwd: root }, env, { client: "gemini" });
    expect(g("session-start")).toBe("{}");
    expect(g("before-agent")).toBe("{}");
    expect(g("post-tool-use")).toBe("{}");
  });

  it("without a session id there is no deferred re-injection (it could fire in another session)", () => {
    record();
    runHook("pre-compact", { cwd: root }, env, { client: "copilot" });
    expect(runHook("post-tool-use", { cwd: root, toolName: "bash" }, env, { client: "copilot" })).toBe("");
    const ag = (n: number) => runHook("pre-invocation", { workspacePaths: [root], initialNumSteps: n }, env, { client: "antigravity" });
    ag(10);
    expect(ag(2)).toBe("{}");
  });

  it("antigravity without workspacePaths does nothing (never writes next to the plugin)", () => {
    const e = { STATE_LEDGER_ROOT: "" };
    const before = process.cwd();
    const out = runHook("post-tool-use", { conversationId: "a", toolCall: { name: "x" } }, e, { client: "antigravity" });
    expect(out).toBe("{}");
    expect(process.cwd()).toBe(before);
    expect(existsSync(join(before, ".state-ledger", "counters", "a"))).toBe(false);
  });

  it("copilot still counts the tool call that carried a pending re-injection", () => {
    const e = { ...env, STATE_LEDGER_REMIND_EVERY: "2" };
    record();
    const c = (toolName: string) => runHook("post-tool-use", { sessionId: "c", cwd: root, toolName }, e, { client: "copilot" });
    runHook("pre-compact", { sessionId: "c", cwd: root }, e, { client: "copilot" });
    expect(JSON.parse(c("bash")).additionalContext).toContain("goal: ship it"); // call 1 (re-inject)
    expect(JSON.parse(c("bash")).additionalContext).toMatch(/2 tool calls/); // call 2 (reminder)
  });
});
