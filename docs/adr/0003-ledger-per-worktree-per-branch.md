# ADR 0003: Ledger per worktree and per branch

Status: accepted (2026-11-26)

## Context

Parallel worktrees, subagents and branch switches must not mix their state.

## Decision

The ledger directory lives at the worktree root (`git rev-parse --show-toplevel`, else cwd, overridable with `STATE_LEDGER_ROOT`), which isolates worktrees naturally. Each branch has its own file. In the file name, `/` becomes `__` and any character outside `[A-Za-z0-9._-]` becomes `-`. A detached HEAD maps to `detached` and a directory without git maps to `default`. The directory contains a `.gitignore` with `*`, so the ledger is never committed.

## Consequences

Subagents on the same branch share one file safely through the lock. Two branch names can collide after sanitizing (`a/b` and `a__b`); this is accepted.
