# ADR 0009: Lock-free PostToolUse reminder counter

Status: accepted (2026-11-26)

## Context

The model may forget to record decisions. A reminder must not add lock contention on every tool call, and heuristic test-failure detection produces false positives.

## Decision

The `PostToolUse` hook keeps a per-session counter in `.state-ledger/counters/<session_id>`, which takes no lock. A `*__ledger_record_event` call resets it. When it reaches `STATE_LEDGER_REMIND_EVERY` (default 25; 0 disables), the hook adds a single non-blocking line through `additionalContext` and resets the counter.

## Consequences

The counter is best-effort, and a lost increment does not matter.
