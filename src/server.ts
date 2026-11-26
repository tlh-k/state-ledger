import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { RootsListChangedNotificationSchema } from "@modelcontextprotocol/sdk/types.js";
import { z } from "zod";
import { KINDS, MAX_REF, MAX_TEXT } from "./schema.js";
import { TOOL_DESCRIPTIONS, callTool, type ToolName } from "./tools.js";
import { VERSION } from "./version.js";

function isGitWorktree(dir: string): boolean {
  try {
    execFileSync("git", ["rev-parse", "--show-toplevel"], { cwd: dir, stdio: "ignore", timeout: 2000 });
    return true;
  } catch {
    return false;
  }
}

export async function serve(): Promise<void> {
  const server = new McpServer({ name: "state-ledger", version: VERSION });
  // Where the ledger lives: the process cwd, or the client's first MCP root when the cwd is
  // not a project (IDE-style clients may start servers outside the workspace).
  let workspace: Promise<string> | undefined;
  const resolveWorkspace = async (): Promise<string> => {
    // A server started inside a git worktree (Claude Code, CLIs) keeps using it; roots are only
    // consulted when the cwd is not a project, e.g. an IDE starting servers from its own dir.
    const cwd = process.cwd();
    if (process.env.STATE_LEDGER_ROOT || isGitWorktree(cwd) || !server.server.getClientCapabilities()?.roots) return cwd;
    try {
      const { roots } = await server.server.listRoots();
      const first = roots.find((r) => r.uri.startsWith("file://"));
      return first ? fileURLToPath(first.uri) : process.cwd();
    } catch {
      return process.cwd();
    }
  };
  const respond = async (name: ToolName, args: Record<string, unknown>) => {
    workspace ??= resolveWorkspace();
    const r = callTool(name, args, await workspace);
    return { content: [{ type: "text" as const, text: r.text }], isError: r.isError };
  };

  server.registerTool(
    "ledger_get_state",
    { description: TOOL_DESCRIPTIONS.ledger_get_state, inputSchema: {}, annotations: { readOnlyHint: true } },
    async () => respond("ledger_get_state", {}),
  );

  server.registerTool(
    "ledger_record_event",
    {
      description: TOOL_DESCRIPTIONS.ledger_record_event,
      inputSchema: {
        kind: z.enum(KINDS),
        text: z.string().min(1).max(MAX_TEXT),
        reason: z.string().max(MAX_TEXT).optional(),
        ref: z.string().max(MAX_REF).optional(),
        supersedes: z.string().optional(),
        resolves: z.string().optional(),
        new_task: z.boolean().optional(),
      },
      annotations: { readOnlyHint: false, idempotentHint: false, destructiveHint: false },
    },
    async (args) => respond("ledger_record_event", args),
  );

  server.registerTool(
    "ledger_prepare_handoff",
    { description: TOOL_DESCRIPTIONS.ledger_prepare_handoff, inputSchema: {}, annotations: { readOnlyHint: false } },
    async () => respond("ledger_prepare_handoff", {}),
  );

  server.server.setNotificationHandler(RootsListChangedNotificationSchema, async () => {
    workspace = undefined;
  });

  await server.connect(new StdioServerTransport());
}
