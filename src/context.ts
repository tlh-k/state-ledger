import { LedgerStore } from "./ledger.js";
import { resolveLocation } from "./paths.js";

export interface ClockOptions {
  /** Clock override (tests); defaults to the real clock. */
  now?: () => Date;
}

/** Open the ledger store for a working directory (current branch, worktree root). */
export function openStore(cwd: string, env: NodeJS.ProcessEnv = process.env, opts: ClockOptions = {}): LedgerStore {
  const loc = resolveLocation(cwd, env);
  const wait = Number(env.STATE_LEDGER_LOCK_WAIT_MS);
  return new LedgerStore({
    dir: loc.dir,
    branch: loc.branch,
    lock: Number.isFinite(wait) && wait > 0 ? { waitMs: wait } : {},
    ...(opts.now ? { now: opts.now } : {}),
  });
}
