import { readFileSync } from "node:fs";
import { openStore } from "./context.js";
import { HOOK_CLIENTS, type HookClient, type HookEvent, PROTOCOLS, runHook } from "./hooks.js";
import { CLIENTS, type Client, init } from "./init.js";
import { serve } from "./server.js";
import { VERSION } from "./version.js";

const USAGE = `state-ledger ${VERSION}
Usage:
  state-ledger serve                         Run the stdio MCP server
  state-ledger hook <event> [--client claude|gemini|copilot|antigravity]
                                             Hook handler (reads JSON on stdin). Events:
                                             session-start, pre-compact, post-tool-use,
                                             before-agent (gemini), pre-invocation (antigravity)
  state-ledger init --client <${CLIENTS.join("|")}> [--dir <project>]
  state-ledger show                          Print the ledger block for this directory
  state-ledger reset                         Archive every record for this branch`;

function arg(argv: string[], name: string): string | undefined {
  const i = argv.indexOf(name);
  return i >= 0 ? argv[i + 1] : undefined;
}

async function main(argv: string[]): Promise<number> {
  const [cmd, sub] = argv;
  switch (cmd) {
    case "serve":
      await serve();
      return -1; // keep running
    case "hook": {
      // Fail-open: any problem means "no output, exit 0" (ADR 0010).
      const flag = arg(argv, "--client");
      const client: HookClient = HOOK_CLIENTS.includes(flag as HookClient) ? (flag as HookClient) : "claude";
      // Some clients (Gemini, Antigravity) expect a JSON object even when there is nothing to say.
      const silent = PROTOCOLS[client].empty ? PROTOCOLS[client].empty + "\n" : "";
      try {
        // Invalid or missing stdin means we cannot trust cwd/session: do nothing.
        const input = JSON.parse(readFileSync(0, "utf8"));
        if (!input || typeof input !== "object") {
          process.stdout.write(silent);
          return 0;
        }
        const out = runHook(sub as HookEvent, input, process.env, { client });
        process.stdout.write(out ? out + "\n" : silent);
      } catch {
        process.stdout.write(silent);
      }
      return 0;
    }
    case "init": {
      const client = arg(argv, "--client") as Client | undefined;
      if (!client || !CLIENTS.includes(client)) {
        console.error(`--client must be one of: ${CLIENTS.join(", ")}`);
        return 2;
      }
      for (const line of init({ client, projectDir: arg(argv, "--dir") ?? process.cwd() })) console.log(line);
      return 0;
    }
    case "write-antigravity-plugin": {
      // Build step: keep the repo's Antigravity plugin files in sync with the code.
      const { antigravityPluginFiles } = await import("./antigravity.js");
      const { mkdirSync, writeFileSync } = await import("node:fs");
      const { dirname, join } = await import("node:path");
      for (const [rel, content] of Object.entries(antigravityPluginFiles())) {
        const dest = join(sub ?? ".", rel);
        mkdirSync(dirname(dest), { recursive: true });
        writeFileSync(dest, content);
      }
      return 0;
    }
    case "show": {
      const s = openStore(process.cwd());
      console.log(s.render() || "ledger: empty");
      return 0;
    }
    case "reset": {
      console.log(`archived ${openStore(process.cwd()).reset()} records`);
      return 0;
    }
    case "--version":
    case "-v":
      console.log(VERSION);
      return 0;
    default:
      console.log(USAGE);
      return cmd ? 2 : 0;
  }
}

main(process.argv.slice(2)).then(
  (code) => {
    if (code >= 0) process.exitCode = code;
  },
  (err) => {
    console.error(`state-ledger: ${(err as Error).message}`);
    process.exitCode = 1;
  },
);
