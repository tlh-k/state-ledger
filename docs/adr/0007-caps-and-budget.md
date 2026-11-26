# ADR 0007: Hard caps and an 800-token render budget

Status: accepted (2026-11-26)

## Context

The ledger must stay small after compaction. If records had no length limit, even the fields that are never trimmed could blow up the budget.

## Decision

Writes reject `text`/`reason` longer than 200 characters and `ref` longer than 120. List caps: decisions 15, rejected 15, verified 20, files 10, blockers 5; on overflow the oldest record is evicted to the archive. Rendering estimates tokens as chars/3 (pessimistic for Turkish) and trims verified facts first, then active files, until the block fits in 800 tokens. Goal, decisions, rejected and blockers are never trimmed. `prepare_handoff` makes that trim permanent.

## Consequences

No tokenizer dependency is needed.
