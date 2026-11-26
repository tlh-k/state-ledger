---
name: state-ledger
description: Keeps a compaction-proof ledger of the session's goal, settled decisions, rejected approaches, verified facts, active files and blockers via the state-ledger MCP tools. Use when a decision is settled, an approach fails, a fact is verified, the user starts a new task, or before a context reset.
---

# State ledger

The ledger survives `/compact`. It is injected at session start and after compaction. Treat it as ground truth for this branch.

## Rules

1. **Never retry an approach under `rejected`** unless the user explicitly asks you to. If new evidence changes things, record a new entry with `supersedes`.
2. Call `ledger_record_event` **immediately** when:
   | Event | kind | Notes |
   | --- | --- | --- |
   | Design or code decision settled | `decision` | `ref` = scope (file/module) |
   | Approach failed (test, build, user veto) | `rejected` | `reason` is required |
   | Fact verified (test passed, behaviour confirmed) | `verified` | `ref` like `src/auth.ts:42` |
   | Started focusing on a file | `file` | `text` = path, `ref` = symbol/line; the same path updates in place |
   | Blocked, or waiting on the user | `blocker` | close later with `kind: "blocker", resolves: "B1"` |
   | Goal clarified | `goal` | overwrites the goal and keeps the records |
3. **New task**: when the user moves on to unrelated work (often after `/clear`), call `ledger_record_event` with `kind: "goal"`, the new goal, and **`new_task: true`**. This archives the old ledger. Do not carry an old ledger into a new task.
4. Write terse entries: `text` and `reason` at most 200 chars, `ref` at most 120. No prose and no full logs. Record the outcome, not the output. Any language is fine.
5. Use `supersedes: "<id>"` instead of adding a contradicting record.
6. Call `ledger_get_state` when you are unsure what has already been tried. Call `ledger_prepare_handoff` before handing work to another agent.
