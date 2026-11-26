import { describe, it, expect, beforeEach } from "vitest";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { callTool } from "../src/tools.js";

const T0 = new Date("2026-11-26T12:00:00Z");
const at = (mins: number) => ({ now: () => new Date(T0.getTime() + mins * 60_000) });

let root: string;
let env: NodeJS.ProcessEnv;
const rec = (args: Record<string, unknown>, mins = 0) => callTool("ledger_record_event", args, root, env, at(mins));
const state = (mins = 0) => callTool("ledger_get_state", {}, root, env, at(mins)).text;

const ledgerDir = () => join(root, ".state-ledger");
const archive = (): Array<Record<string, any>> => {
  const p = join(ledgerDir(), "default.archive.jsonl");
  return existsSync(p) ? readFileSync(p, "utf8").trim().split("\n").map((l) => JSON.parse(l)) : [];
};

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "slt-"));
  env = { STATE_LEDGER_ROOT: root };
});

describe("wire format (golden)", () => {
  it("renders the exact compact block", () => {
    rec({ kind: "goal", text: "Ödeme webhook'unu idempotent yap" });
    rec({ kind: "decision", text: "Stripe event.id ile dedupe", ref: "src/webhook.ts" });
    rec({ kind: "rejected", text: "Redis SETNX", reason: "test ortamında | Redis yok" });
    rec({ kind: "verified", text: "token doğrulama çalışıyor", ref: "src/auth.ts:42" });
    rec({ kind: "file", text: "src/webhook.ts", ref: "handleEvent" });
    rec({ kind: "blocker", text: "Prod secret\nbekleniyor" });
    expect(state(12)).toBe(
      [
        "<state-ledger branch=default last_write=12m>",
        "goal: Ödeme webhook'unu idempotent yap",
        "decisions id|text|ref",
        "D1|Stripe event.id ile dedupe|src/webhook.ts",
        "rejected id|approach|reason|ref",
        "R1|Redis SETNX|test ortamında \\| Redis yok|",
        "verified id|fact|ref",
        "V1|token doğrulama çalışıyor|src/auth.ts:42",
        "files id|path|focus",
        "F1|src/webhook.ts|handleEvent",
        "blockers id|text",
        "B1|Prod secret\\nbekleniyor",
        "</state-ledger>",
      ].join("\n"),
    );
  });

  it("omits empty sections and formats last_write in hours and days", () => {
    rec({ kind: "decision", text: "only one" });
    expect(state(0)).toBe("<state-ledger branch=default last_write=0m>\ndecisions id|text|ref\nD1|only one|\n</state-ledger>");
    expect(state(180)).toContain("last_write=3h>");
    expect(state(60 * 72)).toContain("last_write=3d>");
  });

  it("escapes backslashes, pipes and every newline style", () => {
    rec({ kind: "decision", text: "path c:\\tmp|x" });
    rec({ kind: "decision", text: "a\r\nb\rc\nd" });
    expect(state()).toContain("D1|path c:\\\\tmp\\|x|");
    expect(state()).toContain("D2|a\\nb\\nc\\nd|");
  });

  it("says empty for an empty ledger", () => {
    expect(state()).toBe("ledger: empty");
  });
});

describe("ledger_record_event", () => {
  it("assigns short per-kind ids", () => {
    expect(rec({ kind: "decision", text: "a" }).text).toBe("ok D1");
    expect(rec({ kind: "decision", text: "b" }).text).toBe("ok D2");
    expect(rec({ kind: "rejected", text: "x", reason: "y" }).text).toBe("ok R1");
    expect(rec({ kind: "verified", text: "v" }).text).toBe("ok V1");
    expect(rec({ kind: "file", text: "src/a.ts" }).text).toBe("ok F1");
    expect(rec({ kind: "blocker", text: "b" }).text).toBe("ok B1");
  });

  it("keeps the ledger directory out of git", () => {
    rec({ kind: "decision", text: "a" });
    expect(readFileSync(join(ledgerDir(), ".gitignore"), "utf8").trim()).toBe("*");
  });

  it("keeps goal as a singleton", () => {
    rec({ kind: "goal", text: "first" });
    rec({ kind: "goal", text: "second" });
    expect(state()).toContain("goal: second");
    expect(state()).not.toContain("first");
  });

  it("upserts files by path", () => {
    rec({ kind: "file", text: "src/a.ts", ref: "foo" });
    expect(rec({ kind: "file", text: "src/a.ts", ref: "bar" }).text).toBe("ok F1");
    expect(state()).toContain("files id|path|focus\nF1|src/a.ts|bar\n");
  });

  it("rejects over-long fields and a rejected record without reason", () => {
    for (const bad of [
      { kind: "decision", text: "x".repeat(201) },
      { kind: "rejected", text: "x", reason: "y".repeat(201) },
      { kind: "decision", text: "x", ref: "r".repeat(121) },
      { kind: "rejected", text: "x" },
    ]) {
      expect(rec(bad).isError).toBe(true);
    }
    expect(rec({ kind: "rejected", text: "x" }).text).toMatch(/reason/);
    expect(rec({ kind: "decision", text: "x".repeat(200), ref: "r".repeat(120) }).isError).toBe(false);
  });

  it("supersedes a same-kind record into the archive", () => {
    rec({ kind: "decision", text: "old" });
    expect(rec({ kind: "decision", text: "new", supersedes: "D1" }).text).toBe("ok D2 archived D1");
    expect(state()).not.toContain("D1|");
    expect(archive()[0]).toMatchObject({ reason: "superseded", record: { id: "D1", text: "old" } });
    expect(rec({ kind: "decision", text: "z", supersedes: "R9" }).isError).toBe(true);
  });

  it("resolves a blocker into the archive with its closing note", () => {
    rec({ kind: "blocker", text: "need secret" });
    expect(rec({ kind: "blocker", text: "got it", resolves: "B1" }).text).toBe("ok B1 archived B1");
    expect(state()).toBe("ledger: empty");
    expect(archive()[0]).toMatchObject({ reason: "resolved", note: "got it", record: { id: "B1" } });
  });

  it("new_task archives everything and never reuses ids", () => {
    rec({ kind: "goal", text: "old goal" });
    rec({ kind: "decision", text: "d" });
    rec({ kind: "rejected", text: "r", reason: "x" });
    rec({ kind: "goal", text: "new goal", new_task: true });
    expect(state()).toBe("<state-ledger branch=default last_write=0m>\ngoal: new goal\n</state-ledger>");
    expect(archive().filter((a) => a.reason === "new_task")).toHaveLength(3);
    expect(rec({ kind: "decision", text: "d2" }).text).toBe("ok D2");
  });

  it("evicts the oldest record when a list exceeds its cap", () => {
    for (let i = 1; i <= 15; i++) rec({ kind: "decision", text: `d${i}` });
    expect(rec({ kind: "decision", text: "d16" }).text).toBe("ok D16 archived D1");
    expect(state()).not.toContain("D1|");
    expect(archive()[0]).toMatchObject({ reason: "evicted", record: { id: "D1" } });
  });
});

describe("budget", () => {
  const fill = () => {
    rec({ kind: "goal", text: "g" });
    rec({ kind: "decision", text: "keep me" });
    rec({ kind: "rejected", text: "keep", reason: "me" });
    rec({ kind: "blocker", text: "keep me too" });
    for (let i = 0; i < 20; i++) rec({ kind: "verified", text: `fact ${i} ` + "x".repeat(150) });
    for (let i = 0; i < 10; i++) rec({ kind: "file", text: `src/f${i}.ts`, ref: "y".repeat(100) });
  };

  it("trims verified facts first, oldest first, and never the protected sections", () => {
    fill();
    const out = state();
    expect(Math.ceil(out.length / 3)).toBeLessThanOrEqual(800);
    expect(out).toContain("goal: g");
    expect(out).toContain("D1|keep me|");
    expect(out).toContain("R1|keep|me|");
    expect(out).toContain("B1|keep me too");
    expect(out).toContain("V20|");
    expect(out).not.toContain("V1|");
    // files are untouched while verified facts are still being trimmed
    for (let i = 1; i <= 10; i++) expect(out).toContain(`F${i}|`);
  });

  it("trims files only after every verified fact is gone", () => {
    rec({ kind: "verified", text: "short fact" });
    for (let i = 0; i < 10; i++) rec({ kind: "file", text: `src/${"p".repeat(110)}${i}.ts`, ref: "z".repeat(120) });
    const out = state();
    expect(out).not.toContain("V1|");
    expect(out).not.toContain("F1|");
    expect(out).toContain("F10|");
  });

  it("is only a view until prepare_handoff makes it permanent", () => {
    fill();
    expect(archive()).toEqual([]);
    const handoff = callTool("ledger_prepare_handoff", {}, root, env, at(0)).text;
    expect(handoff).toMatch(/^archived V1,V2,.*\(budget\)\n<state-ledger /);
    expect(archive().length).toBeGreaterThan(0);
    expect(archive().every((a) => a.reason === "budget")).toBe(true);
    expect(handoff.split("\n").slice(1).join("\n")).toBe(state());
  });
});

describe("robustness", () => {
  it("backs up a corrupt ledger and continues empty with a one-line warning", () => {
    mkdirSync(ledgerDir(), { recursive: true });
    writeFileSync(join(ledgerDir(), "default.json"), "{not json");
    const out = state().split("\n");
    expect(out[0]).toMatch(/^ledger: corrupt file backed up/);
    expect(out[1]).toBe("ledger: empty");
    expect(readdirSync(ledgerDir()).some((f) => f.startsWith("default.json.corrupt."))).toBe(true);
    expect(rec({ kind: "decision", text: "after" }).isError).toBe(false);
  });

  it("returns ledger busy while another writer holds the lock", () => {
    mkdirSync(ledgerDir(), { recursive: true });
    writeFileSync(join(ledgerDir(), "default.lock"), "1");
    const r = callTool("ledger_record_event", { kind: "decision", text: "x" }, root, { ...env, STATE_LEDGER_LOCK_WAIT_MS: "50" });
    expect(r).toEqual({ text: "ledger busy: lock timeout, retry shortly", isError: true });
  });

  it("keys the ledger by sanitized branch at the worktree root", () => {
    const repo = mkdtempSync(join(tmpdir(), "slg-"));
    execFileSync("git", ["init", "-q", "-b", "feature/x"], { cwd: repo });
    mkdirSync(join(repo, "sub"));
    callTool("ledger_record_event", { kind: "decision", text: "a" }, join(repo, "sub"), {});
    expect(existsSync(join(repo, ".state-ledger", "feature__x.json"))).toBe(true);
    expect(callTool("ledger_get_state", {}, repo, {}).text).toContain("branch=feature/x");
  });

  it("maps characters outside [A-Za-z0-9._-] to '-'", () => {
    const repo = mkdtempSync(join(tmpdir(), "slg-"));
    execFileSync("git", ["init", "-q", "-b", "fix/a+b@c"], { cwd: repo });
    callTool("ledger_record_event", { kind: "decision", text: "a" }, repo, {});
    expect(existsSync(join(repo, ".state-ledger", "fix__a-b-c.json"))).toBe(true);
  });

  it("uses 'detached' for a detached HEAD", () => {
    const repo = mkdtempSync(join(tmpdir(), "slg-"));
    const git = (...a: string[]) => execFileSync("git", a, { cwd: repo });
    git("init", "-q", "-b", "main");
    git("-c", "user.name=t", "-c", "user.email=t@t", "commit", "-q", "--allow-empty", "-m", "x");
    git("checkout", "-q", "--detach");
    callTool("ledger_record_event", { kind: "decision", text: "a" }, repo, {});
    expect(existsSync(join(repo, ".state-ledger", "detached.json"))).toBe(true);
  });
});
