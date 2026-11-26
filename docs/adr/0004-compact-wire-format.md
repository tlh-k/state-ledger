# ADR 0004: Compact line-based wire format

Status: accepted (2026-11-26)

## Context

Repeating JSON keys on every record wastes tokens. Prior work on TOON-style formats reports more than 50% savings for tabular data.

## Decision

JSON on disk. For the model, a line-based block: each section header is written once, fields are separated by `|`, and empty sections are omitted. Inside fields, `\\`, `|` and newlines are escaped. The block carries `last_write` so the model can tell how stale the ledger is.

## Consequences

A golden test pins the exact output. YAML and Markdown tables were rejected as more verbose.
