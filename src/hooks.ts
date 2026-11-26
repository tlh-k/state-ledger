import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { type ClockOptions, openStore } from "./context.js";
import { resolveLocation, sanitizeBranch } from "./paths.js";
import { LIST_KEYS } from "./schema.js";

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

/** Custom instructions for the compaction summarizer (PreCompact stdout). */
function summaryInstruction(ids: string[]): string {
  const cite = ids.length
    ? ` Its records ${ids.join(", ")} will be visible verbatim: cite them by id (e.g. "see ${ids[0]}") and do not restate their text, reasons or refs.`
    : "";
  return (
    "A structured state ledger (goal, decisions, rejected approaches, verified facts, active files, blockers) " +
    "is re-injected after compaction." + cite +
    " Do not restate those items in the summary or copy the <state-ledger> block; focus on everything else."
  );
}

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
      if (!shouldInject(cwd, input, block, env)) return "";
      return JSON.stringify({
        hookSpecificOutput: { hookEventName: "SessionStart", additionalContext: `${SESSION_HEADER}\n${block}` },
      });
    }
    case "pre-compact": {
      const store = openStore(cwd, env, opts);
      const { block } = store.prepareHandoff();
      if (!block) return "";
      const ledger = store.load();
      return summaryInstruction(LIST_KEYS.flatMap((k) => ledger[k].map((e) => e.id)));
    }
    case "post-tool-use":
      return postToolUse(cwd, input, env);
  }
}

/**
 * On `resume` the transcript already holds the block from an earlier injection, so an
 * unchanged ledger is skipped instead of stacking a ghost copy. Every other source
 * (startup, clear, compact, fork) injects: the context is empty, or (fork) the parent's
 * session id is unknown. Best-effort: any failure to read or record the digest injects.
 */
function shouldInject(cwd: string, input: HookInput, block: string, env: NodeJS.ProcessEnv): boolean {
  if (!input.session_id) return true;
  try {
    // Hash the body only: the header carries last_write, which changes every minute.
    const digest = createHash("sha256").update(block.slice(block.indexOf("\n") + 1)).digest("hex");
    const file = sessionFile(cwd, env, "sessions", input.session_id);
    let seen = "";
    try {
      seen = readFileSync(file, "utf8");
    } catch {
      /* first injection in this session */
    }
    if (input.source === "resume" && seen === digest) return false;
    writeFileSync(file, digest);
  } catch {
    /* cannot record: inject anyway */
  }
  return true;
}

/** Path of a per-session file under .state-ledger/<kind>/ (directory created on demand, git-ignored). */
function sessionFile(cwd: string, env: NodeJS.ProcessEnv, kind: "sessions" | "counters", sessionId: string): string {
  const root = resolveLocation(cwd, env).dir;
  const dir = join(root, kind);
  if (!existsSync(dir)) mkdirSync(dir, { recursive: true });
  const gi = join(root, ".gitignore");
  if (!existsSync(gi)) writeFileSync(gi, "*\n");
  // Session ids are opaque; reuse the branch sanitizer to get a safe file name.
  return join(dir, sanitizeBranch(sessionId));
}

function postToolUse(cwd: string, input: HookInput, env: NodeJS.ProcessEnv): string {
  const raw = env.STATE_LEDGER_REMIND_EVERY;
  const every = raw === undefined || raw === "" ? DEFAULT_REMIND_EVERY : Number(raw);
  if (!Number.isFinite(every) || every <= 0) return "";

  // Lock-free per-session counter, separate from the ledger lock (ADR 0009).
  const file = sessionFile(cwd, env, "counters", input.session_id || "unknown");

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
