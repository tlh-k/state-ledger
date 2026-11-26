import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { type ClockOptions, openStore } from "./context.js";
import { resolveLocation, sanitizeBranch } from "./paths.js";

export type HookEvent = "session-start" | "pre-compact" | "post-tool-use" | "before-agent" | "pre-invocation";

/** Agent clients whose hook protocols we speak (ADR 0011). */
export const HOOK_CLIENTS = ["claude", "gemini", "copilot", "antigravity"] as const;
export type HookClient = (typeof HOOK_CLIENTS)[number];

export interface HookOptions extends ClockOptions {
  client?: HookClient;
}

/** How one client's hook protocol differs; every per-client branch lives here. */
interface Protocol {
  /** Serialize text to add to the model context, in this client's stdout envelope. */
  envelope(eventName: string, text: string): string;
  /** What to print when there is nothing to say ("" = no output). */
  empty: string;
  /** Its pre-compaction hook cannot add context: re-inject at the next injectable event. */
  deferredReinject: boolean;
  /** Event name to report for post-tool-use output. */
  toolEventName: string;
  /** Text to print from the pre-compaction hook (Claude instructs the summarizer). */
  preCompactOutput(keptIds: string[]): string;
}

const hookSpecific = (eventName: string, text: string) =>
  JSON.stringify({ hookSpecificOutput: { hookEventName: eventName, additionalContext: text } });

export const PROTOCOLS: Record<HookClient, Protocol> = {
  claude: {
    envelope: hookSpecific,
    empty: "",
    deferredReinject: false,
    toolEventName: "PostToolUse",
    preCompactOutput: (ids) => summaryInstruction(ids),
  },
  gemini: {
    envelope: hookSpecific,
    empty: "{}", // Gemini CLI requires stdout to be a JSON object
    deferredReinject: true,
    toolEventName: "AfterTool",
    preCompactOutput: () => "{}",
  },
  copilot: {
    envelope: (_name, text) => JSON.stringify({ additionalContext: text }),
    empty: "",
    deferredReinject: true,
    toolEventName: "postToolUse",
    preCompactOutput: () => "",
  },
  antigravity: {
    envelope: (_name, text) => JSON.stringify({ injectSteps: [{ systemMessage: { systemMessage: text } }] }),
    empty: "{}", // Antigravity hooks must always write a JSON object
    deferredReinject: false, // no compaction hook at all; see pre-invocation
    toolEventName: "PostToolUse",
    preCompactOutput: () => "{}",
  },
};

/** Raw hook stdin. Field names differ by client (snake_case vs camelCase). */
interface RawHookInput {
  session_id?: string;
  sessionId?: string;
  conversationId?: string;
  cwd?: string;
  source?: string;
  trigger?: string;
  tool_name?: string;
  toolName?: string;
  /** Antigravity: no cwd, workspaces instead; tool name nested; step count per model call. */
  workspacePaths?: string[];
  toolCall?: { name?: string };
  initialNumSteps?: number;
}

interface HookInput {
  sessionId?: string;
  cwd: string;
  source?: string;
  toolName: string;
  initialNumSteps?: number;
}

/** Normalize the client's input; undefined when the workspace cannot be determined. */
function normalize(raw: RawHookInput, client: HookClient): HookInput | undefined {
  // Antigravity plugin hooks run in the plugin root, so process.cwd() is never the project.
  const cwd = raw.cwd || raw.workspacePaths?.[0] || (client === "antigravity" ? undefined : process.cwd());
  if (!cwd) return undefined;
  const sessionId = raw.session_id ?? raw.sessionId ?? raw.conversationId;
  return {
    cwd,
    ...(sessionId ? { sessionId } : {}),
    ...(raw.source ? { source: raw.source } : {}),
    toolName: raw.tool_name ?? raw.toolName ?? raw.toolCall?.name ?? "",
    ...(typeof raw.initialNumSteps === "number" ? { initialNumSteps: raw.initialNumSteps } : {}),
  };
}

const SESSION_HEADER =
  "Persisted state ledger for this branch (survives compaction). Do not retry rejected approaches. " +
  "Keep it current with ledger_record_event; on a new task use kind=goal with new_task=true.";

/** Custom instructions for the compaction summarizer (Claude Code PreCompact stdout). */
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
 * Handle one hook event and return what to print on stdout, in the given client's protocol
 * (default: Claude Code). Throws on failure; the CLI wrapper turns every failure into the
 * client's silent answer with exit 0 (ADR 0010).
 */
export function runHook(event: HookEvent, raw: RawHookInput, env: NodeJS.ProcessEnv = process.env, opts: HookOptions = {}): string {
  const client = opts.client ?? "claude";
  const proto = PROTOCOLS[client];
  const input = normalize(raw, client);
  const out = input ? dispatch(event, input, env, opts, proto) : "";
  return out || proto.empty;
}

function dispatch(event: HookEvent, input: HookInput, env: NodeJS.ProcessEnv, opts: ClockOptions, proto: Protocol): string {
  const session = new SessionFiles(input, env);
  const reinject = (eventName: string) => {
    if (!session.takePending()) return "";
    const block = openStore(input.cwd, env, opts).render();
    return block ? proto.envelope(eventName, `${SESSION_HEADER}\n${block}`) : "";
  };
  switch (event) {
    case "session-start": {
      const block = openStore(input.cwd, env, opts).render();
      if (!block || !shouldInject(session, input, block)) return "";
      return proto.envelope("SessionStart", `${SESSION_HEADER}\n${block}`);
    }
    case "pre-compact": {
      const { block, kept } = openStore(input.cwd, env, opts).prepareHandoff();
      if (!block) return "";
      if (proto.deferredReinject) session.setPending();
      return proto.preCompactOutput(kept);
    }
    case "before-agent":
      return reinject("BeforeAgent");
    case "pre-invocation":
      // Antigravity has no compaction hook; a drop in the step count means a checkpoint
      // replaced older steps, so re-inject once (best-effort inference, ADR 0011).
      if (session.stepsDropped(input.initialNumSteps)) session.setPending();
      return reinject("PreInvocation");
    case "post-tool-use": {
      // Count every call first, then let a pending re-injection take precedence over a reminder.
      const reminder = postToolUse(session, input, env, proto);
      return (proto.deferredReinject ? reinject(proto.toolEventName) : "") || reminder;
    }
    default:
      return "";
  }
}

/**
 * Per-session scratch files under .state-ledger/<kind>/<session> (lock-free, git-ignored).
 * Session-scoped state (pending re-injection, step counts, resume digests) is disabled
 * without a session id, because a shared key could fire in an unrelated session.
 */
class SessionFiles {
  constructor(
    private readonly input: HookInput,
    private readonly env: NodeJS.ProcessEnv,
  ) {}

  path(kind: "sessions" | "counters" | "pending" | "steps", fallbackId?: string): string | undefined {
    const id = this.input.sessionId ?? fallbackId;
    if (!id) return undefined;
    const root = resolveLocation(this.input.cwd, this.env).dir;
    const dir = join(root, kind);
    if (!existsSync(dir)) mkdirSync(dir, { recursive: true });
    const gi = join(root, ".gitignore");
    if (!existsSync(gi)) writeFileSync(gi, "*\n");
    // Session ids are opaque; reuse the branch sanitizer to get a safe file name.
    return join(dir, sanitizeBranch(id));
  }

  setPending(): void {
    const file = this.path("pending");
    if (file) writeFileSync(file, "1");
  }

  /** True once if a re-injection is pending; clears the flag. */
  takePending(): boolean {
    const file = this.path("pending");
    if (!file || !existsSync(file)) return false;
    rmSync(file, { force: true });
    return true;
  }

  /** Record this call's step count; true if it went down since the previous call. */
  stepsDropped(steps: number | undefined): boolean {
    const file = this.path("steps");
    if (steps === undefined || !file) return false;
    let prev = -1;
    try {
      prev = parseInt(readFileSync(file, "utf8"), 10);
    } catch {
      /* first call */
    }
    writeFileSync(file, String(steps));
    return prev >= 0 && steps < prev;
  }
}

/**
 * On `resume` the transcript already holds the block from an earlier injection, so an
 * unchanged ledger is skipped instead of stacking a ghost copy. Every other source
 * (startup, clear, compact, fork) injects: the context is empty, or (fork) the parent's
 * session id is unknown. Best-effort: any failure to read or record the digest injects.
 */
function shouldInject(session: SessionFiles, input: HookInput, block: string): boolean {
  try {
    const file = session.path("sessions");
    if (!file) return true;
    // Hash the body only: the header carries last_write, which changes every minute.
    const digest = createHash("sha256").update(block.slice(block.indexOf("\n") + 1)).digest("hex");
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

function postToolUse(session: SessionFiles, input: HookInput, env: NodeJS.ProcessEnv, proto: Protocol): string {
  const raw = env.STATE_LEDGER_REMIND_EVERY;
  const every = raw === undefined || raw === "" ? DEFAULT_REMIND_EVERY : Number(raw);
  if (!Number.isFinite(every) || every <= 0) return "";

  // Lock-free per-session counter, separate from the ledger lock (ADR 0009). A shared
  // fallback key is acceptable here: the worst case is an early or late reminder.
  const file = session.path("counters", "unknown")!;

  // Tool names differ per client: mcp__…__ledger_record_event, mcp_state-ledger_ledger_record_event, …
  if (input.toolName.endsWith("ledger_record_event")) {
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
    return proto.envelope(
      proto.toolEventName,
      `ledger: ${n} tool calls since last record. If a decision was made or an approach failed, call ledger_record_event.`,
    );
  }
  writeFileSync(file, String(n));
  return "";
}
