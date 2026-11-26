# ADR 0008: Claude Code plugin plus `init` for other clients

Status: accepted (2026-11-26)

## Context

Editing users' `settings.json` is fragile and hard to undo. A Claude Code plugin can bundle a skill, hooks and an MCP server.

## Decision

The repository root is both a plugin and a single-plugin marketplace. Other clients use `npx -y github:tlh-k/state-ledger init --client cursor|cline|codex`, which writes the MCP config plus an idempotent, marker-delimited rules/AGENTS.md block. Because plugins install via git clone, `dist/` is committed and CI checks that it matches the source. npm publishing is deferred.

## Consequences

Install and uninstall are clean in Claude Code. OpenCode is deferred to v2 because its compaction hook is undocumented.
