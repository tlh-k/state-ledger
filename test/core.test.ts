import { describe, it, expect, beforeEach } from "vitest";
import { mkdtempSync, readFileSync, writeFileSync, existsSync, readdirSync, utimesSync, mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { sanitizeBranch } from "../src/paths.js";
import { escapeField, render, estimateTokens } from "../src/render.js";
import { LedgerStore, LedgerError } from "../src/ledger.js";
import { acquireLock, LockTimeoutError } from "../src/lock.js";

const NOW = new Date("2026-11-26T12:00:00Z");
let dir: string;
let store: LedgerStore;

function archive(): Array<Record<string, unknown>> {
  const p = join(dir, "main.archive.jsonl");
  if (!existsSync(p)) return [];
  return readFileSync(p, "utf8").trim().split("\n").map((l) => JSON.parse(l));
}

beforeEach(() => {
  dir = join(mkdtempSync(join(tmpdir(), "sl-")), ".state-ledger");
  store = new LedgerStore({ dir, branch: "main", now: () => NOW });
});

describe("sanitizeBranch", () => {
  it("maps slashes and unsafe characters", () => {
    expect(sanitizeBranch("feature/x")).toBe("feature__x");
    expect(sanitizeBranch("fix/a b:c")).toBe("fix__a-b-c");
    expect(sanitizeBranch("release-1.2_x")).toBe("release-1.2_x");
  });
});

describe("escapeField", () => {
  it("escapes backslash, pipe and newlines", () => {
    expect(escapeField("a|b")).toBe("a\\|b");
    expect(escapeField("a\nb\r\nc")).toBe("a\\nb\\nc");
    expect(escapeField("c:\\x")).toBe("c:\\\\x");
  });
});

describe("record_event", () => {
  it("creates the directory with a self-ignoring .gitignore", () => {
    store.record({ kind: "decision", text: "use JSON" });
    expect(readFileSync(join(dir, ".gitignore"), "utf8").trim()).toBe("*");
  });

  it("assigns per-kind incrementing ids", () => {
    expect(store.record({ kind: "decision", text: "a" }).id).toBe("D1");
    expect(store.record({ kind: "decision", text: "b" }).id).toBe("D2");
    expect(store.record({ kind: "rejected", text: "x", reason: "y" }).id).toBe("R1");
    expect(store.record({ kind: "verified", text: "v", ref: "src/a.ts:1" }).id).toBe("V1");
  });

  it("keeps goal as a singleton", () => {
    store.record({ kind: "goal", text: "first" });
    store.record({ kind: "goal", text: "second" });
    expect(store.load().goal?.text).toBe("second");
  });

  it("upserts files by path", () => {
    const a = store.record({ kind: "file", text: "src/a.ts", ref: "foo" });
    const b = store.record({ kind: "file", text: "src/a.ts", ref: "bar" });
    expect(b.id).toBe(a.id);
    const files = store.load().active_files;
    expect(files).toHaveLength(1);
    expect(files[0]?.ref).toBe("bar");
  });

  it("rejects over-long text and missing reason", () => {
    expect(() => store.record({ kind: "decision", text: "x".repeat(201) })).toThrow(LedgerError);
    expect(() => store.record({ kind: "decision", text: "x", ref: "r".repeat(121) })).toThrow(LedgerError);
    expect(() => store.record({ kind: "rejected", text: "x" })).toThrow(/reason/);
  });

  it("supersedes a same-kind record into the archive", () => {
    store.record({ kind: "decision", text: "old" });
    const r = store.record({ kind: "decision", text: "new", supersedes: "D1" });
    expect(r.archived).toEqual(["D1"]);
    expect(store.load().decisions.map((d) => d.id)).toEqual(["D2"]);
    expect(archive()[0]).toMatchObject({ reason: "superseded", record: { id: "D1" } });
    expect(() => store.record({ kind: "decision", text: "z", supersedes: "R9" })).toThrow(LedgerError);
  });

  it("resolves blockers into the archive", () => {
    store.record({ kind: "blocker", text: "need secret" });
    const r = store.record({ kind: "blocker", text: "got it", resolves: "B1" });
    expect(r.archived).toEqual(["B1"]);
    expect(store.load().open_blockers).toHaveLength(0);
    expect(archive()[0]).toMatchObject({ reason: "resolved", note: "got it" });
  });

  it("new_task archives every active record", () => {
    store.record({ kind: "goal", text: "old goal" });
    store.record({ kind: "decision", text: "d" });
    store.record({ kind: "rejected", text: "r", reason: "x" });
    store.record({ kind: "goal", text: "new goal", new_task: true });
    const l = store.load();
    expect(l.goal?.text).toBe("new goal");
    expect(l.decisions).toHaveLength(0);
    expect(l.rejected).toHaveLength(0);
    expect(archive().filter((a) => a.reason === "new_task")).toHaveLength(3);
    // ids are never reused
    expect(store.record({ kind: "decision", text: "d2" }).id).toBe("D2");
  });

  it("evicts the oldest record when a list exceeds its cap", () => {
    for (let i = 0; i < 16; i++) store.record({ kind: "decision", text: `d${i}` });
    const ids = store.load().decisions.map((d) => d.id);
    expect(ids).toHaveLength(15);
    expect(ids[0]).toBe("D2");
    expect(archive()[0]).toMatchObject({ reason: "evicted", record: { id: "D1" } });
  });
});

describe("corruption", () => {
  it("backs up a corrupt file and continues with an empty ledger", () => {
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, "main.json"), "{not json");
    const l = store.load();
    expect(l.decisions).toEqual([]);
    expect(store.warnings[0]).toMatch(/corrupt/);
    expect(readdirSync(dir).some((f) => f.startsWith("main.json.corrupt."))).toBe(true);
  });
});

describe("render", () => {
  it("renders nothing for an empty ledger", () => {
    expect(render(store.load(), { now: NOW })).toBe("");
  });

  it("renders the golden compact block", () => {
    store.record({ kind: "goal", text: "Ödeme webhook'unu idempotent yap" });
    store.record({ kind: "decision", text: "Stripe event.id ile dedupe", ref: "src/webhook.ts" });
    store.record({ kind: "rejected", text: "Redis SETNX", reason: "test ortamında | Redis yok" });
    store.record({ kind: "verified", text: "token doğrulama çalışıyor", ref: "src/auth.ts:42" });
    store.record({ kind: "file", text: "src/webhook.ts", ref: "handleEvent" });
    store.record({ kind: "blocker", text: "Prod secret\nbekleniyor" });
    const later = new Date(NOW.getTime() + 12 * 60_000);
    expect(render(store.load(), { now: later })).toBe(
      [
        "<state-ledger branch=main last_write=12m>",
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

  it("trims verified facts first, then files, to fit the budget", () => {
    store.record({ kind: "goal", text: "g" });
    for (let i = 0; i < 20; i++) store.record({ kind: "verified", text: `fact ${i} ` + "x".repeat(150) });
    for (let i = 0; i < 10; i++) store.record({ kind: "file", text: `src/f${i}.ts`, ref: "y".repeat(100) });
    const out = render(store.load(), { now: NOW, budgetTokens: 800 });
    expect(estimateTokens(out)).toBeLessThanOrEqual(800);
    expect(out).toContain("V20|");
    expect(out).not.toContain("V1|");
    expect(out).toContain("F10|");
  });

  it("prepareHandoff makes the budget trim permanent", () => {
    for (let i = 0; i < 20; i++) store.record({ kind: "verified", text: "x".repeat(190) });
    const { block, archived } = store.prepareHandoff();
    expect(archived.length).toBeGreaterThan(0);
    expect(archive().every((a) => a.reason === "budget")).toBe(true);
    expect(estimateTokens(block)).toBeLessThanOrEqual(800);
    expect(store.load().verified_facts.length).toBe(20 - archived.length);
  });
});

describe("lock", () => {
  it("removes a stale lock", () => {
    mkdirSync(dir, { recursive: true });
    const p = join(dir, "main.lock");
    writeFileSync(p, "999");
    const old = (Date.now() - 60_000) / 1000;
    utimesSync(p, old, old);
    const release = acquireLock(p, { waitMs: 100 });
    release();
    expect(existsSync(p)).toBe(false);
  });

  it("times out on a fresh lock", () => {
    mkdirSync(dir, { recursive: true });
    const p = join(dir, "main.lock");
    writeFileSync(p, "999");
    expect(() => acquireLock(p, { waitMs: 80 })).toThrow(LockTimeoutError);
  });
});
