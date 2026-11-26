# ADR 0005: Injection only at session start and after compaction

Status: accepted (2026-11-26)

## Context

Claude Code has no hook that fires at a context percentage, and hook input carries no token counts. PreCompact stdout only instructs the summarizer and cannot add context after compaction. SessionStart with source `compact` runs after compaction, and its `additionalContext` is added to the new context.

## Decision

The `SessionStart` hook (all sources: startup, resume, clear, compact, fork) injects the ledger as message content when the ledger is non-empty. The `PreCompact` hook prunes the ledger permanently and tells the summarizer not to restate ledger content. Compaction is never blocked. Nothing is ever written to the system prompt, and the tool list never changes mid-session. Between those points the model calls `ledger_get_state` on demand. The original spec's 70% threshold is dropped.

## Consequences

The KV-cache prefix stays stable. The ledger costs tokens only at well-defined points, never every N turns.

## Amendment (2026-11-26): no duplicate injection on resume

A real-session check (#4) showed that every `claude --resume` fired `SessionStart:resume` and stacked another identical block on top of the one already in the transcript.

Only `resume` is deduplicated now. The hook keeps a lock-free digest of the injected block body (header excluded, since `last_write` changes every minute) under `sessions/<session_id>`. If that digest has not changed, the hook skips the block.

`startup`, `clear` and `compact` always inject, because the context is empty. `fork` also always injects, because the hook does not know the parent's session id; a fork may therefore hold one extra copy. A missing `session_id`, or a digest that cannot be read or written, also falls back to injecting.

## Amendment (2026-11-26): summarizer cites ids (#5)

The PreCompact instruction now lists the active record ids, which `prepare_handoff` reads under its lock, and asks the summarizer to cite them by id instead of restating them.

This was measured in realistic sessions with haiku and a manual `/compact`. In all 5 runs, before and after the change, the verbatim block was never copied. Prose restatement fell only slightly: about 5.5 to 4.7 lines and about 1,780 to 1,420 characters per summary, while id citations roughly doubled.

Restating is mitigated, not prevented. The summarizer is the client's own model, and the design excludes blocking compaction or a second LLM call.
