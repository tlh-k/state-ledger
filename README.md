# state-ledger

**A compaction-proof decision ledger for coding agents.** · [Türkçe](README.tr.md)

When a long agent session hits `/compact`, the natural-language summary loses what matters most: which decisions were settled, which approaches **already failed and why**, and what was verified. The agent then retries a failed fix and spirals.

`state-ledger` keeps that cognitive state in a tiny, deterministic, per-branch JSON ledger and re-injects it after every compaction as a compact block of about 800 tokens or less:

```
<state-ledger branch=main last_write=12m>
goal: Make the payment webhook idempotent
decisions id|text|ref
D1|Dedupe on Stripe event.id|src/webhook.ts
rejected id|approach|reason|ref
R1|Redis SETNX|no Redis in test env|
verified id|fact|ref
V1|token validation works|src/auth.ts:42
blockers id|text
B1|Waiting for prod webhook secret
</state-ledger>
```

There are no ML models, no embeddings, no cloud and no secondary LLM calls. It uses local files, 3 MCP tools and a few hooks.

## Install

### Claude Code (plugin: skill + hooks + MCP)

```
/plugin marketplace add tlh-k/state-ledger
/plugin install state-ledger@state-ledger
```

### Cursor, Cline, Codex

```bash
npx -y github:tlh-k/state-ledger init --client cursor   # or: cline, codex
```

This writes the MCP server config and a short rules block (`.cursor/rules`, `.clinerules`, or `AGENTS.md`).

### Antigravity (plugin: hooks + MCP + rules + skill)

```bash
agy plugin install https://github.com/tlh-k/state-ledger
```

Or, without the `agy` CLI, from a project folder:

```bash
npx -y github:tlh-k/state-ledger init --client antigravity
```

This installs the plugin into `~/.gemini/config/plugins/state-ledger/`. Restart Antigravity afterwards. It works with every model you pick in Antigravity (Gemini, Claude, …).

### Gemini CLI, GitHub Copilot (CLI + VS Code agent)

Run in your project folder:

```bash
npx -y github:tlh-k/state-ledger init --client gemini    # or: copilot
```

| Client | What `init` writes |
| --- | --- |
| Gemini CLI | `~/.gemini/settings.json` (MCP + 4 hooks), project `GEMINI.md` block |
| Copilot | `~/.copilot/mcp-config.json`, `~/.copilot/hooks/state-ledger.json`, project `.vscode/mcp.json` and `.github/copilot-instructions.md` block |

`init` writes to user-level config (`~/.gemini`, `~/.copilot`). It merges into existing files and only adds or updates the `state-ledger` entries. VS Code's Copilot agent hooks are in preview; if they don't fire, MCP and the instructions still work. Copilot hooks include a `powershell` command for Windows.

Hooks run on every tool call, so `init` copies the bundle to `~/.state-ledger/` and points the hooks there, which keeps them fast and offline. Re-run `init` to update. Project files use the portable `npx` command, so they are safe to commit.

### Automation by client

| Client | Injection at session start | After compaction |
| --- | --- | --- |
| Claude Code | ✅ | ✅ `SessionStart:compact` |
| Gemini CLI | ✅ | ✅ on the next prompt (`PreCompress` → `BeforeAgent`) |
| Copilot CLI / VS Code | ✅ | ✅ on the next tool call (`preCompact` → `postToolUse`) |
| Antigravity | ✅ | ⚠️ best-effort: re-injected when a checkpoint shrinks the step count |
| Cursor / Cline / Codex | rules file only | rules file only |

## How it works

| When | What happens |
| --- | --- |
| Session start (`startup`, `resume`, `clear`, `compact`, `fork`) | If the ledger is non-empty, it is added as **message content** (never the system prompt), so the KV-cache prefix stays intact. On `resume` it is skipped if this session already received the same content; every other source always injects. |
| During work | The agent calls `ledger_record_event` (guided by the skill/rules). After 25 tool calls without a record, a one-line reminder is added. |
| `PreCompact` | The ledger is pruned to budget. The summarizer gets the active record ids and is asked to cite them by id instead of restating them. |
| After compaction | `SessionStart:compact` re-injects the cleaned ledger. |

### MCP tools

| Tool | Purpose |
| --- | --- |
| `ledger_get_state` | Return the compact block |
| `ledger_record_event` | `kind`: `goal`, `decision`, `rejected` (needs `reason`), `verified`, `file`, `blocker`. Optional fields: `supersedes`, `resolves`, `new_task` |
| `ledger_prepare_handoff` | Prune to budget and return the block |

### Storage

`.state-ledger/` sits at the worktree root and holds one file per branch (`feature/x` → `feature__x.json`), plus an `archive.jsonl` and a lockfile. The directory ignores itself in git.

### Limits

| Item | Limit |
| --- | --- |
| `text` | 200 chars |
| `ref` | 120 chars |
| decisions | 15 |
| rejected | 15 |
| verified | 20 |
| files | 10 |
| blockers | 5 |

When the render exceeds 800 tokens, verified facts and then files are trimmed. The goal, decisions, rejected approaches and blockers are never trimmed.

### Environment

| Variable | Default | Meaning |
| --- | --- | --- |
| `STATE_LEDGER_REMIND_EVERY` | `25` | Tool calls between reminders (`0` = off) |
| `STATE_LEDGER_ROOT` | worktree root | Override the ledger location |
| `STATE_LEDGER_LOCK_WAIT_MS` | `2000` | Lock wait before giving up |

### CLI

```bash
state-ledger show     # print the block for the current branch
state-ledger reset    # archive everything for the current branch
```

## Known limitations

- The PreCompact instruction lists the active record ids and asks the summarizer to cite them (`see R1`) instead of restating them. In realistic sessions the block itself was never copied, but the summary still restates a few records in prose: about 4–5 lines per summary, down from 5–6. The summarizer is the client's model, so this is mitigated, not prevented.
- Cursor, Cline and Codex have no hooks, so recording relies on the rules block there. The `last_write` field shows how long ago the agent last recorded.
- Antigravity has no compaction hook, so re-injection is inferred from a drop in the step count, which Antigravity's docs do not guarantee.
- A forked session may carry one extra copy of the block.

## Design

See [docs/SPEC.md](docs/SPEC.md) (Turkish), [docs/adr/](docs/adr) and [docs/GLOSSARY.md](docs/GLOSSARY.md).

## Development

```bash
npm install
npm run check   # typecheck + tests + build + e2e on the built bundle
```

`dist/` is committed because Claude Code plugins install via git clone. CI fails if `dist/` is stale.

## License

MIT
