import { describe, it, expect, beforeEach } from "vitest";
import { spawn, spawnSync, execFileSync } from "node:child_process";
import { createInterface } from "node:readline";
import { existsSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const BUNDLE = resolve(__dirname, "../../dist/state-ledger.mjs");
const ENV = { ...process.env, STATE_LEDGER_ROOT: "" };

interface RpcResponse {
  id: number;
  result?: any;
  error?: { message: string };
}

let repo: string;
beforeEach(() => {
  repo = mkdtempSync(join(tmpdir(), "sle2e-"));
  execFileSync("git", ["init", "-q", "-b", "feature/demo"], { cwd: repo });
});

/** Minimal stdio JSON-RPC client for the bundled MCP server, already initialized. */
async function startServer(cwd: string, roots?: string[]) {
  const child = spawn(process.execPath, [BUNDLE, "serve"], { cwd, env: ENV });
  const pending = new Map<number, (msg: RpcResponse) => void>();
  createInterface({ input: child.stdout }).on("line", (line) => {
    let msg: RpcResponse;
    try {
      msg = JSON.parse(line);
    } catch {
      return; // not a JSON-RPC frame
    }
    const req = msg as RpcResponse & { method?: string };
    if (req.method === "roots/list") {
      send({ id: req.id, result: { roots: (roots ?? []).map((p) => ({ uri: `file://${p}`, name: "ws" })) } });
      return;
    }
    pending.get(msg.id)?.(msg);
    pending.delete(msg.id);
  });
  let nextId = 1;
  const send = (msg: object) => child.stdin.write(JSON.stringify({ jsonrpc: "2.0", ...msg }) + "\n");
  const request = (method: string, params: object = {}) =>
    new Promise<RpcResponse>((res, rej) => {
      const id = nextId++;
      const timer = setTimeout(() => rej(new Error(`timeout waiting for ${method}`)), 10_000);
      pending.set(id, (m) => {
        clearTimeout(timer);
        res(m);
      });
      send({ id, method, params });
    });
  const stop = () =>
    new Promise<void>((res) => {
      child.once("exit", () => res());
      child.kill();
    });

  const capabilities = roots ? { roots: { listChanged: true } } : {};
  const init = await request("initialize", { protocolVersion: "2025-06-18", capabilities, clientInfo: { name: "e2e", version: "0" } });
  send({ method: "notifications/initialized" });
  const call = async (name: string, args: object = {}) =>
    ((await request("tools/call", { name, arguments: args })).result?.content?.[0]?.text as string) ?? "";
  return { init, request, call, stop };
}

function hook(event: string, stdin: string, cwd = repo) {
  return spawnSync(process.execPath, [BUNDLE, "hook", event], { cwd, input: stdin, encoding: "utf8", env: ENV });
}

describe("bundle: serve over stdio", () => {
  it("lists exactly three tools and round-trips a record", async () => {
    const s = await startServer(repo);
    try {
      expect(s.init.result.serverInfo.name).toBe("state-ledger");
      const list = await s.request("tools/list");
      expect(list.result.tools.map((t: { name: string }) => t.name).sort()).toEqual([
        "ledger_get_state",
        "ledger_prepare_handoff",
        "ledger_record_event",
      ]);
      expect(await s.call("ledger_record_event", { kind: "rejected", text: "Redis SETNX", reason: "no Redis in CI" })).toBe("ok R1");
      const state = await s.call("ledger_get_state");
      expect(state).toContain("R1|Redis SETNX|no Redis in CI|");
      expect(state).toContain("branch=feature/demo");
    } finally {
      await s.stop();
    }
  });
});

describe("bundle: workspace from MCP roots", () => {
  it("writes the ledger into the client's workspace root, not the server's cwd", async () => {
    const elsewhere = mkdtempSync(join(tmpdir(), "sle2e-cwd-"));
    const s = await startServer(elsewhere, [repo]);
    try {
      expect(await s.call("ledger_record_event", { kind: "goal", text: "via roots" })).toBe("ok goal");
    } finally {
      await s.stop();
    }
    expect(existsSync(join(repo, ".state-ledger", "feature__demo.json"))).toBe(true);
    expect(existsSync(join(elsewhere, ".state-ledger"))).toBe(false);
  });
});

describe("bundle: cwd in a git repo wins over MCP roots", () => {
  it("keeps the ledger in the repo the server was started in (Claude Code behaviour unchanged)", async () => {
    const other = mkdtempSync(join(tmpdir(), "sle2e-root-"));
    const s = await startServer(repo, [other]);
    try {
      await s.call("ledger_record_event", { kind: "goal", text: "stay here" });
    } finally {
      await s.stop();
    }
    expect(existsSync(join(repo, ".state-ledger", "feature__demo.json"))).toBe(true);
    expect(existsSync(join(other, ".state-ledger"))).toBe(false);
  });
});

describe("bundle: hooks", () => {
  it("session-start injects the ledger of the current branch, stored under its sanitized name", async () => {
    const input = JSON.stringify({ session_id: "e2e", cwd: repo, source: "compact" });
    expect(hook("session-start", input)).toMatchObject({ status: 0, stdout: "" });

    const s = await startServer(repo);
    try {
      expect(await s.call("ledger_record_event", { kind: "goal", text: "ship it" })).toBe("ok goal");
    } finally {
      await s.stop();
    }
    expect(existsSync(join(repo, ".state-ledger", "feature__demo.json"))).toBe(true);

    const out = hook("session-start", input);
    expect(out.status).toBe(0);
    const ctx = JSON.parse(out.stdout).hookSpecificOutput;
    expect(ctx.hookEventName).toBe("SessionStart");
    expect(ctx.additionalContext).toContain("<state-ledger branch=feature/demo");
    expect(ctx.additionalContext).toContain("goal: ship it");

    // the hook resolves the ledger by branch: another branch sees nothing
    execFileSync("git", ["checkout", "-q", "-b", "feature/other"], { cwd: repo });
    expect(hook("session-start", input)).toMatchObject({ status: 0, stdout: "" });
  });

  it("post-tool-use fails open on garbage stdin and touches nothing", () => {
    expect(hook("post-tool-use", "this is not json {")).toMatchObject({ status: 0, stdout: "" });
    expect(existsSync(join(repo, ".state-ledger"))).toBe(false);
  });

  it("antigravity hooks always answer with a JSON object", () => {
    const r = spawnSync(process.execPath, [BUNDLE, "hook", "session-start", "--client", "antigravity"], {
      cwd: repo, input: "garbage", encoding: "utf8", env: ENV,
    });
    expect(r).toMatchObject({ status: 0, stdout: "{}\n" });
  });

  it("an unknown hook event also fails open", () => {
    expect(hook("no-such-event", "{}")).toMatchObject({ status: 0, stdout: "" });
  });
});
