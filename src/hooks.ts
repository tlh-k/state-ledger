import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { type ClockOptions, openStore } from "./context.js";
import { resolveLocation, sanitizeBranch } from "./paths.js";

export type HookEvent = "session-start" | "pre-compact" | "post-tool-use";

interface HookInput {
  session_id?: string;
  cwd?: string;
  source?: string;
  trigger?: string;
  tool_name?: string;
}

const SESSION_HEADER =
  "Persisted state ledger for this branch (survives compaction). Do not retry rejected approaches. " +
  "Keep it current with ledger_record_event; on a new task use kind=goal with new_task=true.";

const SUMMARY_INSTRUCTION =
  "A structured state ledger (goal, decisions, rejected approaches, verified facts, active files, blockers) " +
  "is re-injected after compaction. Do not restate those items in the summary; focus on everything else.";

const DEFAULT_REMIND_EVERY = 25;

/**
 * Handle one Claude Code hook event and return what to print on stdout.
 * Throws on failure; the CLI wrapper turns every failure into a silent exit 0.
 */
export function runHook(event: HookEvent, input: HookInput, env: NodeJS.ProcessEnv = process.env, opts: ClockOptions = {}): string {
  const cwd = input.cwd || process.cwd();
  switch (event) {
    case "session-start": {
      const block = openStore(cwd, env, opts).render();
      if (!block) return "";
      return JSON.stringify({
        hookSpecificOutput: { hookEventName: "SessionStart", additionalContext: `${SESSION_HEADER}\n${block}` },
      });
    }
    case "pre-compact": {
      const { block } = openStore(cwd, env, opts).prepareHandoff();
      return block ? SUMMARY_INSTRUCTION : "";
    }
    case "post-tool-use":
      return postToolUse(cwd, input, env);
  }
}

function postToolUse(cwd: string, input: HookInput, env: NodeJS.ProcessEnv): string {
  const raw = env.STATE_LEDGER_REMIND_EVERY;
  const every = raw === undefined || raw === "" ? DEFAULT_REMIND_EVERY : Number(raw);
  if (!Number.isFinite(every) || every <= 0) return "";

  // Lock-free per-session counter, separate from the ledger lock (ADR 0009).
  const dir = join(resolveLocation(cwd, env).dir, "counters");
  if (!existsSync(dir)) mkdirSync(dir, { recursive: true });
  const gi = join(dir, "..", ".gitignore");
  if (!existsSync(gi)) writeFileSync(gi, "*\n");
  const file = join(dir, sanitizeBranch(input.session_id || "unknown"));

  const tool = input.tool_name || "";
  if (tool === "ledger_record_event" || tool.endsWith("__ledger_record_event")) {
    writeFileSync(file, "0");
    return "";
  }
  let n = 0;
  try {
    n = parseInt(readFileSync(file, "utf8"), 10) || 0;
  } catch {
    /* first call */
  }
  n++;
  if (n >= every) {
    writeFileSync(file, "0");
    return JSON.stringify({
      hookSpecificOutput: {
        hookEventName: "PostToolUse",
        additionalContext: `ledger: ${n} tool calls since last record. If a decision was made or an approach failed, call ledger_record_event.`,
      },
    });
  }
  writeFileSync(file, String(n));
  return "";
}
