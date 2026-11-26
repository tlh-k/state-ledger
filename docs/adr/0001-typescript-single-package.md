# ADR 0001: TypeScript single package with one bundled CLI

Status: accepted (2026-11-26)

## Context

The MCP server, hook handlers and installer must share the same ledger logic and ship through one channel. The official MCP SDK is TypeScript, OpenCode plugins are JS/TS, and `npx` gives one-command install.

## Decision

One ESM TypeScript package (Node >= 20). esbuild bundles everything into `dist/state-ledger.mjs`, a CLI with subcommands `serve`, `hook`, `init`, `show`, `reset`. All runtime libraries are bundled, so the package has no runtime dependencies.

## Consequences

Python was rejected because an OpenCode adapter would still need JS. A single bundle means no install-time build step.
