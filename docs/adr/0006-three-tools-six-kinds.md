# ADR 0006: Three MCP tools, six record kinds

Status: accepted (2026-11-26)

## Context

Each tool schema costs tokens up front and makes tool selection harder for the model. The original spec had no way to set `goal` or `active_files`.

## Decision

Keep exactly three tools: `ledger_get_state`, `ledger_record_event` and `ledger_prepare_handoff`. `record_event` takes `kind` in `goal | decision | rejected | verified | file | blocker`, plus `supersedes` (same-kind id, moves the old record to the archive), `resolves` (a blocker id, moves it to the archive) and `new_task` (goal only, archives everything). `goal` is a singleton. `file` upserts by path. Ids are short and per kind (`D1`, `R2`) and are never reused.

## Consequences

Resetting for a new task needs no fourth tool.
