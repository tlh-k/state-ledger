import { execFileSync } from "node:child_process";
import { join } from "node:path";

export const LEDGER_DIRNAME = ".state-ledger";

/** Turn a git branch name into a safe file-name stem. */
export function sanitizeBranch(branch: string): string {
  return branch.replace(/\//g, "__").replace(/[^A-Za-z0-9._-]/g, "-");
}

function git(cwd: string, args: string[]): string | null {
  try {
    return execFileSync("git", args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"], timeout: 2000 }).trim();
  } catch {
    return null;
  }
}

export interface Location {
  root: string;
  /** Raw branch name, or "detached" / "default". */
  branch: string;
  /** Absolute path of the .state-ledger directory. */
  dir: string;
}

/**
 * Resolve where the ledger lives for a working directory:
 * worktree root (or STATE_LEDGER_ROOT, or cwd outside git) + current branch.
 */
export function resolveLocation(cwd: string, env: NodeJS.ProcessEnv = process.env): Location {
  const top = git(cwd, ["rev-parse", "--show-toplevel"]);
  const root = env.STATE_LEDGER_ROOT || top || cwd;
  let branch = "default";
  if (top !== null) {
    branch = git(cwd, ["symbolic-ref", "--short", "-q", "HEAD"]) || "detached";
  }
  return { root, branch, dir: join(root, LEDGER_DIRNAME) };
}
