import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";
import { KINDS, MAX_REF, MAX_TEXT } from "./schema.js";
import { TOOL_DESCRIPTIONS, callTool, type ToolName } from "./tools.js";
import { VERSION } from "./version.js";

export async function serve(): Promise<void> {
  const server = new McpServer({ name: "state-ledger", version: VERSION });
  const cwd = process.cwd();
  const respond = (name: ToolName, args: Record<string, unknown>) => {
    const r = callTool(name, args, cwd);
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

  await server.connect(new StdioServerTransport());
}
