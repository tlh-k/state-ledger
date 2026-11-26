export const SCHEMA_V = 1;

export const KINDS = ["goal", "decision", "rejected", "verified", "file", "blocker"] as const;
export type Kind = (typeof KINDS)[number];

export interface Entry {
  id: string;
  text: string;
  reason?: string;
  ref?: string;
  at: string;
}

export interface Ledger {
  meta: {
    schema_v: number;
    branch: string;
    updated_at: string | null;
    next_id: Record<IdPrefix, number>;
  };
  goal: { text: string; at: string } | null;
  decisions: Entry[];
  rejected: Entry[];
  verified_facts: Entry[];
  active_files: Entry[];
  open_blockers: Entry[];
}

export type ListKey = "decisions" | "rejected" | "verified_facts" | "active_files" | "open_blockers";
export type IdPrefix = "D" | "R" | "V" | "F" | "B";

export const LISTS: Record<Exclude<Kind, "goal">, { key: ListKey; prefix: IdPrefix; cap: number }> = {
  decision: { key: "decisions", prefix: "D", cap: 15 },
  rejected: { key: "rejected", prefix: "R", cap: 15 },
  verified: { key: "verified_facts", prefix: "V", cap: 20 },
  file: { key: "active_files", prefix: "F", cap: 10 },
  blocker: { key: "open_blockers", prefix: "B", cap: 5 },
};

export const LIST_KEYS: ListKey[] = ["decisions", "rejected", "verified_facts", "active_files", "open_blockers"];

export const MAX_TEXT = 200;
export const MAX_REF = 120;
export const BUDGET_TOKENS = 800;

export function emptyLedger(branch: string): Ledger {
  return {
    meta: { schema_v: SCHEMA_V, branch, updated_at: null, next_id: { D: 1, R: 1, V: 1, F: 1, B: 1 } },
    goal: null,
    decisions: [],
    rejected: [],
    verified_facts: [],
    active_files: [],
    open_blockers: [],
  };
}

export function isEmpty(l: Ledger): boolean {
  return l.goal === null && LIST_KEYS.every((k) => l[k].length === 0);
}
