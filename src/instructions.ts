/** Rules block written into AGENTS.md / Cursor rules / .clinerules by `init`. Keep it short. */
export const RULES_BLOCK = `## State ledger (MCP: state-ledger)

This project keeps a compaction-proof decision ledger. Rules:

1. At the start of every session, call \`ledger_get_state\` once and respect it. Never retry an approach listed under \`rejected\`.
2. Call \`ledger_record_event\` right away when:
   - a design or code decision is settled → \`kind: "decision"\`
   - an approach fails (test, build, user veto) → \`kind: "rejected"\` with a short \`reason\`
   - a fact is verified (test passed, behaviour confirmed) → \`kind: "verified"\` with \`ref\` like \`src/a.ts:42\`
   - you start focusing on a file → \`kind: "file"\` (text = path, ref = symbol/line)
   - you are blocked or need the user → \`kind: "blocker"\`; close it with \`resolves: "B1"\`
3. When the user switches to a **new task**, call \`ledger_record_event\` with \`kind: "goal"\` and \`new_task: true\` so the old ledger is archived.
4. Keep entries short (text ≤200 chars, no prose). Use \`supersedes: "<id>"\` instead of adding a contradicting record.
5. Before a long context reset (or when asked to hand off), call \`ledger_prepare_handoff\`.
`;

export const MARK_START = "<!-- state-ledger:start -->";
export const MARK_END = "<!-- state-ledger:end -->";
