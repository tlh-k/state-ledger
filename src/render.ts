import { BUDGET_TOKENS, type Entry, type Ledger, isEmpty } from "./schema.js";

/** Pessimistic token estimate (Turkish tokenizes worse than English). */
export function estimateTokens(s: string): number {
  return Math.ceil(s.length / 3);
}

export function escapeField(s: string): string {
  return s.replace(/\\/g, "\\\\").replace(/\|/g, "\\|").replace(/\r?\n|\r/g, "\\n");
}

function ago(iso: string | null, now: Date): string {
  if (!iso) return "never";
  const mins = Math.max(0, Math.round((now.getTime() - new Date(iso).getTime()) / 60_000));
  if (mins < 60) return `${mins}m`;
  const h = Math.round(mins / 60);
  return h < 48 ? `${h}h` : `${Math.round(h / 24)}d`;
}

const row = (...f: Array<string | undefined>) => f.map((x) => escapeField(x ?? "")).join("|");

export interface RenderOptions {
  now?: Date;
  budgetTokens?: number;
}

export interface RenderResult {
  block: string;
  /** Ids dropped from the view to fit the budget (oldest first). */
  dropped: string[];
}

function build(l: Ledger, verified: Entry[], files: Entry[], now: Date): string {
  const out: string[] = [`<state-ledger branch=${escapeField(l.meta.branch)} last_write=${ago(l.meta.updated_at, now)}>`];
  if (l.goal) out.push(`goal: ${escapeField(l.goal.text)}`);
  const section = (header: string, rows: string[]) => {
    if (rows.length) out.push(header, ...rows);
  };
  section("decisions id|text|ref", l.decisions.map((e) => row(e.id, e.text, e.ref)));
  section("rejected id|approach|reason|ref", l.rejected.map((e) => row(e.id, e.text, e.reason, e.ref)));
  section("verified id|fact|ref", verified.map((e) => row(e.id, e.text, e.ref)));
  section("files id|path|focus", files.map((e) => row(e.id, e.text, e.ref)));
  section("blockers id|text", l.open_blockers.map((e) => row(e.id, e.text)));
  out.push("</state-ledger>");
  return out.join("\n");
}

/**
 * Render the compact wire block. Verified facts, then active files, are trimmed
 * oldest-first until the block fits the budget; other sections are never trimmed.
 */
export function renderWithDrops(l: Ledger, opts: RenderOptions = {}): RenderResult {
  if (isEmpty(l)) return { block: "", dropped: [] };
  const now = opts.now ?? new Date();
  const budget = opts.budgetTokens ?? BUDGET_TOKENS;
  const verified = [...l.verified_facts];
  const files = [...l.active_files];
  const dropped: string[] = [];
  let block = build(l, verified, files, now);
  while (estimateTokens(block) > budget && (verified.length || files.length)) {
    const victim = verified.length ? verified.shift()! : files.shift()!;
    dropped.push(victim.id);
    block = build(l, verified, files, now);
  }
  return { block, dropped };
}

export function render(l: Ledger, opts: RenderOptions = {}): string {
  return renderWithDrops(l, opts).block;
}
