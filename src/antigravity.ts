import { RULES_BLOCK } from "./instructions.js";
import { VERSION } from "./version.js";

const hook = (event: string) => ({
  type: "command",
  // Antigravity runs plugin hooks with cwd = <plugin-root>.
  command: `node ./dist/state-ledger.mjs hook ${event} --client antigravity`,
  timeout: 10,
});

const json = (v: unknown) => JSON.stringify(v, null, 2) + "\n";

/**
 * The Antigravity plugin, as files relative to the plugin root (excluding dist/).
 * The repo ships these at its root (written by the build) and `init --client antigravity`
 * installs the same set, so both install paths stay identical.
 */
export function antigravityPluginFiles(): Record<string, string> {
  return {
    ".antigravity-plugin/plugin.json": json({
      $schema: "https://antigravity.google/schemas/v1/plugin.json",
      name: "state-ledger",
      displayName: "State Ledger",
      version: VERSION,
      description: "Compaction-proof decision ledger: goal, decisions, rejected approaches, verified facts, files and blockers survive context checkpoints.",
      repository: "https://github.com/tlh-k/state-ledger",
    }),
    "hooks.json": json({
      "state-ledger": {
        enabled: true,
        SessionStart: [hook("session-start")],
        PreInvocation: [hook("pre-invocation")],
        PostToolUse: [{ matcher: "*", hooks: [hook("post-tool-use")] }],
      },
    }),
    "mcp_config.json": json({
      mcpServers: { "state-ledger": { command: "node", args: ["${PLUGIN_ROOT}/dist/state-ledger.mjs", "serve"] } },
    }),
    "rules/AGENTS.md": RULES_BLOCK,
  };
}
