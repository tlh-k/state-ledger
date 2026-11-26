import { type ClockOptions, openStore } from "./context.js";
import { LedgerError, type RecordInput } from "./ledger.js";
import { LockTimeoutError } from "./lock.js";

export interface ToolResult {
  text: string;
  isError: boolean;
}

export const TOOL_DESCRIPTIONS = {
  ledger_get_state:
    "Return the compact state ledger for this branch: goal, decisions, rejected approaches, verified facts, active files, open blockers.",
  ledger_record_event:
    "Record one ledger event. kind: goal | decision | rejected (needs reason) | verified | file (text=path, ref=focus) | blocker. " +
    "text <=200 chars, ref <=120. supersedes=<same-kind id> replaces a record; resolves=<B id> closes a blocker (kind=blocker); " +
    "new_task=true with kind=goal archives everything and starts fresh.",
  ledger_prepare_handoff:
    "Prune the ledger to its budget (archiving overflow) and return the block to carry across a context reset.",
} as const;

export type ToolName = keyof typeof TOOL_DESCRIPTIONS;

/** Transport-independent tool dispatcher; never throws. */
export function callTool(
  name: ToolName,
  args: Record<string, unknown>,
  cwd: string,
  env: NodeJS.ProcessEnv = process.env,
  opts: ClockOptions = {},
): ToolResult {
  try {
    const store = openStore(cwd, env, opts);
    const warn = () => (store.warnings.length ? store.warnings.join("\n") + "\n" : "");
    switch (name) {
      case "ledger_get_state": {
        const block = store.render();
        return { text: warn() + (block || "ledger: empty"), isError: false };
      }
      case "ledger_record_event": {
        const r = store.record(args as unknown as RecordInput);
        const tail = r.archived.length ? ` archived ${r.archived.join(",")}` : "";
        return { text: `${warn()}ok ${r.id}${tail}`, isError: false };
      }
      case "ledger_prepare_handoff": {
        const { block, archived } = store.prepareHandoff();
        const head = archived.length ? `archived ${archived.join(",")} (budget)\n` : "";
        return { text: warn() + head + (block || "ledger: empty"), isError: false };
      }
      default:
        return { text: `unknown tool ${String(name)}`, isError: true };
    }
  } catch (err) {
    if (err instanceof LockTimeoutError) return { text: "ledger busy: lock timeout, retry shortly", isError: true };
    if (err instanceof LedgerError) return { text: `ledger: ${err.message}`, isError: true };
    return { text: `ledger: internal error: ${(err as Error).message}`, isError: true };
  }
}
