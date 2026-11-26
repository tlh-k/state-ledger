import { openSync, closeSync, writeSync, statSync, unlinkSync } from "node:fs";

export class LockTimeoutError extends Error {
  constructor(path: string) {
    super(`ledger busy: could not acquire ${path}`);
    this.name = "LockTimeoutError";
  }
}

export interface LockOptions {
  /** Max time to wait for the lock (default 2000 ms). */
  waitMs?: number;
  /** Locks older than this are considered stale and removed (default 10000 ms). */
  staleMs?: number;
}

const sleepBuf = new Int32Array(new SharedArrayBuffer(4));
function sleepSync(ms: number): void {
  Atomics.wait(sleepBuf, 0, 0, ms);
}

/** Acquire an exclusive lockfile synchronously. Returns a release function. */
export function acquireLock(path: string, opts: LockOptions = {}): () => void {
  const waitMs = opts.waitMs ?? 2000;
  const staleMs = opts.staleMs ?? 10_000;
  const deadline = Date.now() + waitMs;
  for (;;) {
    try {
      const fd = openSync(path, "wx");
      writeSync(fd, `${process.pid} ${new Date().toISOString()}`);
      closeSync(fd);
      return () => {
        try {
          unlinkSync(path);
        } catch {
          /* already gone */
        }
      };
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== "EEXIST") throw err;
    }
    try {
      if (Date.now() - statSync(path).mtimeMs > staleMs) {
        unlinkSync(path);
        continue;
      }
    } catch {
      continue; // lock vanished between calls; retry immediately
    }
    if (Date.now() >= deadline) throw new LockTimeoutError(path);
    sleepSync(25);
  }
}
