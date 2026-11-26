import { readFileSync } from "node:fs";
import { openStore } from "./context.js";
import { type HookEvent, runHook } from "./hooks.js";
import { CLIENTS, type Client, init } from "./init.js";
import { serve } from "./server.js";
import { VERSION } from "./version.js";

const USAGE = `state-ledger ${VERSION}
Usage:
  state-ledger serve                         Run the stdio MCP server
  state-ledger hook <session-start|pre-compact|post-tool-use>
                                             Claude Code hook handler (reads JSON on stdin)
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
      try {
        // Invalid or missing stdin means we cannot trust cwd/session: do nothing.
        const input = JSON.parse(readFileSync(0, "utf8"));
        if (!input || typeof input !== "object") return 0;
        const out = runHook(sub as HookEvent, input);
        if (out) process.stdout.write(out + "\n");
      } catch {
        /* swallow */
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
