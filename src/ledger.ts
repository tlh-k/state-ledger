import { appendFileSync, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { acquireLock, type LockOptions } from "./lock.js";
import { sanitizeBranch } from "./paths.js";
import { renderWithDrops } from "./render.js";
import {
  type Entry, type Kind, type Ledger, type ListKey, KINDS, LISTS, LIST_KEYS, MAX_REF, MAX_TEXT, emptyLedger,
} from "./schema.js";

export class LedgerError extends Error {
  constructor(msg: string) {
    super(msg);
    this.name = "LedgerError";
  }
}

export interface RecordInput {
  kind: Kind;
  text: string;
  reason?: string;
  ref?: string;
  supersedes?: string;
  resolves?: string;
  new_task?: boolean;
}

export interface RecordResult {
  id: string;
  archived: string[];
}

export type ArchiveReason = "superseded" | "resolved" | "evicted" | "budget" | "new_task" | "reset";

export interface StoreOptions {
  dir: string;
  branch: string;
  now?: () => Date;
  lock?: LockOptions;
}

const KEY_TO_KIND: Record<ListKey, Kind> = {
  decisions: "decision", rejected: "rejected", verified_facts: "verified", active_files: "file", open_blockers: "blocker",
};

export class LedgerStore {
  readonly file: string;
  readonly archiveFile: string;
  readonly lockFile: string;
  readonly warnings: string[] = [];
  private readonly now: () => Date;

  constructor(private readonly opts: StoreOptions) {
    const stem = sanitizeBranch(opts.branch);
    this.file = join(opts.dir, `${stem}.json`);
    this.archiveFile = join(opts.dir, `${stem}.archive.jsonl`);
    this.lockFile = join(opts.dir, `${stem}.lock`);
    this.now = opts.now ?? (() => new Date());
  }

  private ensureDir(): void {
    if (!existsSync(this.opts.dir)) mkdirSync(this.opts.dir, { recursive: true });
    const gi = join(this.opts.dir, ".gitignore");
    if (!existsSync(gi)) writeFileSync(gi, "*\n");
  }

  /** Read the ledger. A corrupt file is backed up and replaced by an empty ledger. */
  load(): Ledger {
    if (!existsSync(this.file)) return emptyLedger(this.opts.branch);
    try {
      const parsed = JSON.parse(readFileSync(this.file, "utf8")) as Ledger;
      const base = emptyLedger(this.opts.branch);
      return { ...base, ...parsed, meta: { ...base.meta, ...parsed.meta, next_id: { ...base.meta.next_id, ...parsed.meta?.next_id } } };
    } catch {
      const backup = `${this.file}.corrupt.${this.now().getTime()}`;
      try {
        renameSync(this.file, backup);
      } catch {
        /* ignore */
      }
      this.warnings.push(`ledger: corrupt file backed up to ${backup}; starting empty`);
      return emptyLedger(this.opts.branch);
    }
  }

  private save(l: Ledger): void {
    this.ensureDir();
    const tmp = `${this.file}.tmp-${process.pid}`;
    writeFileSync(tmp, JSON.stringify(l, null, 2));
    renameSync(tmp, this.file);
  }

  private archive(items: Array<{ kind: Kind; record: unknown; reason: ArchiveReason; note?: string }>): void {
    if (!items.length) return;
    this.ensureDir();
    const at = this.now().toISOString();
    appendFileSync(this.archiveFile, items.map((i) => JSON.stringify({ archived_at: at, ...i })).join("\n") + "\n");
  }

  /** Run a read-modify-write under the lock. */
  private mutate<T>(fn: (l: Ledger, arch: (kind: Kind, record: unknown, reason: ArchiveReason, note?: string) => void) => T): T {
    this.ensureDir();
    const release = acquireLock(this.lockFile, this.opts.lock);
    try {
      const l = this.load();
      const pending: Array<{ kind: Kind; record: unknown; reason: ArchiveReason; note?: string }> = [];
      const result = fn(l, (kind, record, reason, note) => pending.push(note === undefined ? { kind, record, reason } : { kind, record, reason, note }));
      l.meta.updated_at = this.now().toISOString();
      this.archive(pending);
      this.save(l);
      return result;
    } finally {
      release();
    }
  }

  record(input: RecordInput): RecordResult {
    validate(input);
    return this.mutate((l, arch) => {
      const at = this.now().toISOString();
      const archived: string[] = [];
      const text = input.text.trim();

      if (input.kind === "goal") {
        if (input.new_task) {
          if (l.goal) arch("goal", l.goal, "new_task");
          for (const key of LIST_KEYS) {
            for (const e of l[key]) {
              arch(KEY_TO_KIND[key], e, "new_task");
              archived.push(e.id);
            }
            l[key] = [];
          }
        }
        l.goal = { text, at };
        return { id: "goal", archived };
      }

      const spec = LISTS[input.kind];
      const list = l[spec.key];

      if (input.resolves) {
        const idx = l.open_blockers.findIndex((e) => e.id === input.resolves);
        if (idx < 0) throw new LedgerError(`resolves: no open blocker ${input.resolves}`);
        const [b] = l.open_blockers.splice(idx, 1);
        arch("blocker", b, "resolved", text);
        return { id: input.resolves, archived: [input.resolves] };
      }

      if (input.kind === "file") {
        const existing = list.find((e) => e.text === text);
        if (existing) {
          if (input.ref !== undefined) existing.ref = input.ref;
          existing.at = at;
          list.splice(list.indexOf(existing), 1);
          list.push(existing); // most recently touched goes last (evicted last)
          return { id: existing.id, archived };
        }
      }

      if (input.supersedes) {
        const idx = list.findIndex((e) => e.id === input.supersedes);
        if (idx < 0) throw new LedgerError(`supersedes: no active ${input.kind} with id ${input.supersedes}`);
        const [old] = list.splice(idx, 1);
        arch(input.kind, old, "superseded");
        archived.push(input.supersedes);
      }

      const id = `${spec.prefix}${l.meta.next_id[spec.prefix]++}`;
      const entry: Entry = { id, text, at };
      if (input.reason !== undefined) entry.reason = input.reason.trim();
      if (input.ref !== undefined) entry.ref = input.ref.trim();
      list.push(entry);
      while (list.length > spec.cap) {
        const evicted = list.shift()!;
        arch(input.kind, evicted, "evicted");
        archived.push(evicted.id);
      }
      return { id, archived };
    });
  }

  /** Permanently apply the budget trim and return the block to inject. */
  prepareHandoff(): { block: string; archived: string[]; kept: string[] } {
    const { archived, kept } = this.mutate((l, arch) => {
      const { dropped } = renderWithDrops(l, { now: this.now() });
      for (const id of dropped) {
        for (const key of ["verified_facts", "active_files"] as const) {
          const idx = l[key].findIndex((e) => e.id === id);
          if (idx >= 0) arch(KEY_TO_KIND[key], l[key].splice(idx, 1)[0], "budget");
        }
      }
      // ids still active after the trim, read under the same lock
      return { archived: dropped, kept: LIST_KEYS.flatMap((k) => l[k].map((e) => e.id)) };
    });
    return { block: this.render(), archived, kept };
  }

  /** Archive everything and start empty (ids keep counting). */
  reset(): number {
    return this.mutate((l, arch) => {
      let n = 0;
      if (l.goal) {
        arch("goal", l.goal, "reset");
        l.goal = null;
        n++;
      }
      for (const key of LIST_KEYS) {
        for (const e of l[key]) arch(KEY_TO_KIND[key], e, "reset");
        n += l[key].length;
        l[key] = [];
      }
      return n;
    });
  }

  render(): string {
    return renderWithDrops(this.load(), { now: this.now() }).block;
  }
}

function validate(i: RecordInput): void {
  if (!KINDS.includes(i.kind)) throw new LedgerError(`kind must be one of ${KINDS.join(", ")}`);
  if (typeof i.text !== "string" || !i.text.trim()) throw new LedgerError("text is required");
  if (i.text.length > MAX_TEXT) throw new LedgerError(`text is ${i.text.length} chars; max ${MAX_TEXT}. Shorten it.`);
  if (i.reason !== undefined && i.reason.length > MAX_TEXT) throw new LedgerError(`reason is ${i.reason.length} chars; max ${MAX_TEXT}.`);
  if (i.ref !== undefined && i.ref.length > MAX_REF) throw new LedgerError(`ref is ${i.ref.length} chars; max ${MAX_REF}.`);
  if (i.kind === "rejected" && !i.reason?.trim()) throw new LedgerError("rejected requires a reason");
  if (i.new_task && i.kind !== "goal") throw new LedgerError("new_task is only valid with kind=goal");
  if (i.resolves && i.kind !== "blocker") throw new LedgerError("resolves is only valid with kind=blocker");
  if (i.supersedes && (i.kind === "goal" || i.resolves)) throw new LedgerError("supersedes is not valid here");
}
