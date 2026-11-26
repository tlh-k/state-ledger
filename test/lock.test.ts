import { describe, it, expect } from "vitest";
import { existsSync, mkdtempSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { acquireLock, LockTimeoutError } from "../src/lock.js";

const lockPath = () => join(mkdtempSync(join(tmpdir(), "sll-")), "main.lock");

describe("lock", () => {
  it("removes a stale lock left by a crashed process", () => {
    const p = lockPath();
    writeFileSync(p, "999");
    const old = (Date.now() - 60_000) / 1000;
    utimesSync(p, old, old);
    const release = acquireLock(p, { waitMs: 100 });
    expect(existsSync(p)).toBe(true);
    release();
    expect(existsSync(p)).toBe(false);
  });

  it("times out while a fresh lock is held", () => {
    const p = lockPath();
    writeFileSync(p, "999");
    expect(() => acquireLock(p, { waitMs: 80 })).toThrow(LockTimeoutError);
  });
});
