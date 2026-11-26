# ADR 0010: Hooks fail open

Status: accepted (2026-11-26)

## Context

A ledger problem must never block or break a coding session.

## Decision

Every hook handler catches all errors, including a lock timeout, and exits 0 with no output. The MCP tools, by contrast, return `isError` with a standard `ledger busy` message on lock timeout, so the agent can retry.

## Consequences

A failure only means the ledger is missing for one event. The session itself never breaks.
