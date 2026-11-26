# ADR 0011: One hook core, per-client protocols (Gemini CLI, Copilot, Antigravity)

Status: accepted (2026-11-26)

## Context

Gemini CLI, GitHub Copilot (CLI and VS Code agent hooks) and Google Antigravity all have their own hook systems and MCP config files, and each uses a different protocol:

| Client | Inject at start | Pre-compaction hook | Output envelope | Input quirks |
| --- | --- | --- | --- | --- |
| Claude Code | `SessionStart` | `PreCompact`: can instruct the summarizer | `hookSpecificOutput.additionalContext` | snake_case |
| Gemini CLI | `SessionStart` | `PreCompress`: advisory, cannot add context | same as Claude; stdout must be JSON only | snake_case |
| Copilot | `sessionStart` | `preCompact`: notification only | `{ additionalContext }` | camelCase `toolName` |
| Antigravity | `SessionStart` | none; there is a compaction "checkpoint" but no hook | `{ injectSteps: [{ systemMessage: { systemMessage } }] }`; always JSON | `conversationId`, `workspacePaths[]`, `toolCall.name`, no `cwd` |

## Decision

- **One hook core, many protocols.** `runHook(event, input, env, { client })` normalizes the input field names. A single formatter wraps the injected text in each client's envelope. The CLI takes `hook <event> --client <name>`.
- **Deferred re-injection.** Where the pre-compaction hook cannot add context (Gemini, Copilot), it prunes the ledger and sets a per-session *pending* flag. The next injectable event then injects the ledger once and clears the flag: `BeforeAgent` for Gemini, `postToolUse` for Copilot.
- **Antigravity checkpoints.** Antigravity has no compaction hook. `PreInvocation` records `initialNumSteps`; when it drops, a checkpoint has replaced older steps, so the ledger is re-injected once. This is an inference, not documented behaviour. It is best-effort, and it never injects twice for the same drop, because the Antigravity docs warn that repeated injections accumulate.
- **Session-scoped state needs a session id.** Pending re-injections, Antigravity step counts and resume digests are disabled when the hook input carries no session or conversation id. A shared fallback key could otherwise fire in an unrelated session. Only the reminder counter falls back to a shared key, where the worst case is an early or late reminder.
- **MCP workspace from roots.** IDE-style clients may start the MCP server outside the project. Only when the server's cwd is *not* inside a git worktree, and the client advertises MCP `roots`, does the server write the ledger under the first `file://` root. That keeps Claude Code and the CLIs unchanged. `STATE_LEDGER_ROOT` overrides both.
- **No workspace, no action.** Antigravity hook input has no `cwd`. When `workspacePaths` is missing, the hook prints `{}` and writes nothing, because the hook's own cwd is the read-only plugin root.
- **Copilot hooks** carry identical `bash` and `powershell` commands, so they also run on Windows. VS Code loads `~/.copilot/hooks/`, but its agent hooks are still in preview.
- **Install paths:**
  - Antigravity is a plugin. The repo root ships `.antigravity-plugin/plugin.json`, `hooks.json`, `mcp_config.json` and `rules/AGENTS.md`, which the build generates from code. `init --client antigravity` installs the same files into `~/.gemini/config/plugins/state-ledger/`.
  - Gemini CLI and Copilot hooks run on every tool call, so `init` copies the bundle to `~/.state-ledger/` and points user-level hooks and MCP at that copy. That keeps them fast and offline, and keeps personal paths out of repo files.
  - Project files use the portable `npx` command: `.vscode/mcp.json`, `GEMINI.md` and `.github/copilot-instructions.md`.
- **Not supported:**
  - a Gemini CLI extension, because its `hooks/hooks.json` path collides with the Claude plugin's file of a different format;
  - the Copilot cloud agent, whose MCP is configured in repo settings.

## Consequences

Claude Code behaviour is unchanged. Hooks keep the Claude protocol, and the server keeps its git cwd. The other clients get automatic injection at session start and after compaction. After re-running `init`, the local bundle stays in sync. Antigravity's re-injection after a checkpoint rests on an undocumented signal and should be checked in a real session.
