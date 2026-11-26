# ADR 0005: Injection only at session start and after compaction

Status: accepted (2026-11-26)

## Context

Claude Code has no hook that fires at a context percentage, and hook input carries no token counts. PreCompact stdout only instructs the summarizer and cannot add context after compaction. SessionStart with source `compact` runs after compaction, and its `additionalContext` is added to the new context.

## Decision

The `SessionStart` hook (all sources: startup, resume, clear, compact, fork) injects the ledger as message content when the ledger is non-empty. The `PreCompact` hook prunes the ledger permanently and tells the summarizer not to restate ledger content. Compaction is never blocked. Nothing is ever written to the system prompt, and the tool list never changes mid-session. Between those points the model calls `ledger_get_state` on demand. The original spec's 70% threshold is dropped.

## Consequences

The KV-cache prefix stays stable. The ledger costs tokens only at well-defined points, never every N turns.
