# ADR 0002: JSON storage with atomic writes and a lockfile

Status: accepted (2026-11-26)

## Context

The ledger holds a few dozen records. SQLite would add a native dependency that breaks `npx` and plugin installs on some platforms.

## Decision

Store each ledger as one JSON file. Writes go to a temp file followed by `rename` (atomic). Concurrent writers serialize through `<branch>.lock`, which is created with `wx`. A lock older than 10 s is stale and gets removed. Writers wait at most 2 s. A corrupt file is backed up as `.corrupt.<ts>` and replaced by an empty ledger.

## Consequences

Last-writer-loses is prevented without a database. If a process crashes while holding the lock, the 10 s TTL bounds the damage.
