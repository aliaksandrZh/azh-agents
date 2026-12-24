import { describe, expect, it } from "vitest";
import { spawnSync, execFileSync } from "node:child_process";
import { rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { MCP_SERVER, INTEGRATION_ENABLED, tempDir, cleanupAll, initWorkspaceRepo } from "./helpers.ts";

function rpc(manifestPath: string, requests: unknown[], env: NodeJS.ProcessEnv = {}): { id?: unknown; result?: Record<string, unknown>; error?: { code: number; message: string } }[] {
  const input = requests.map((r) => JSON.stringify(r)).join("\n") + "\n";
  const res = spawnSync(process.execPath, [MCP_SERVER, manifestPath], { input, encoding: "utf8", env: { ...process.env, ...env } });
  expect(res.status, res.stderr).toBe(0);
  return res.stdout.split("\n").filter((l) => l.trim()).map((l) => JSON.parse(l));
}

function manifestFile(dir: string, tools: string[]): string {
  const path = join(dir, "agent.json");
  rmSync(path, { force: true });
  writeFileSync(path, JSON.stringify({ name: "tester", tools }));
  return path;
}

const initialize = (manifestPath: string) =>
  rpc(manifestPath, [{ jsonrpc: "2.0", id: 1, method: "initialize", params: {} }]);
const listRequest = { jsonrpc: "2.0", id: 2, method: "tools/list" };
const call = (name: string, args: unknown) => ({ jsonrpc: "2.0", id: 3, method: "tools/call", params: { name, arguments: args } });

describe.skipIf(!INTEGRATION_ENABLED)("communication-channel MCP server over stdio", () => {
  it("registers only the manifest's communication tools; unlisted and unknown names are not registered", () => {
    const dir = tempDir("comm-");
    try {
      const manifestPath = manifestFile(dir, [
        "report_completion", "report_progress", "report_blocker", "stale_tool",
      ]);
      const [list] = rpc(manifestPath, [listRequest]);
      const names = ((list!.result as { tools: { name: string }[] }).tools).map((t) => t.name);
      expect(names).toEqual(["report_completion", "report_progress", "report_blocker"]);
      for (const tool of (list!.result as { tools: Record<string, unknown>[] }).tools) {
        expect(typeof tool.description).toBe("string");
        expect((tool.inputSchema as { type: string }).type).toBe("object");
        expect(tool.schema).toBeUndefined();
      }
      const [denied] = rpc(manifestPath, [call("request_decision", { issue: "i", context: "c", options: ["o"] })]);
      expect(denied!.error!.code).toBe(-32602);
      expect(denied!.error!.message).toMatch(/not registered/);
    } finally {
      cleanupAll([dir]);
    }
  });

  it("initialize answers with the communication-channel server info; notifications get no reply", () => {
    const dir = tempDir("comm-init-");
    try {
      const manifestPath = manifestFile(dir, ["report_completion"]);
      const replies = rpc(manifestPath, [
        { jsonrpc: "2.0", method: "notifications/initialized" },
        { jsonrpc: "2.0", id: 1, method: "initialize", params: {} },
      ]);
      expect(replies).toHaveLength(1);
      expect((replies[0]!.result!.serverInfo as { name: string }).name).toBe("communication-channel");
    } finally {
      cleanupAll([dir]);
    }
  });

  it("a valid payload succeeds with the acknowledgment hint; an invalid payload is an error naming the field", () => {
    const dir = tempDir("comm-valid-");
    try {
      const manifestPath = manifestFile(dir, ["report_progress", "report_completion"]);
      const [valid] = rpc(manifestPath, [call("report_progress", { status: "implementing" })]);
      expect(valid!.error).toBeUndefined();
      expect((valid!.result as { content: { text: string }[] }).content[0]!.text).toMatch(/Recorded: report_progress/);

      const replies = rpc(manifestPath, [
        call("report_progress", { status: "implementing", note: "n" }),
        call("report_completion", { summary: "sneaky payload" }),
      ]);
      expect(replies[0]!.error!.code).toBe(-32602);
      expect(replies[0]!.error!.message).toMatch(/note/);
      expect(replies[1]!.error!.message).toMatch(/summary/);
    } finally {
      cleanupAll([dir]);
    }
  });

  it("escalation tools hint the park semantics and report_completion settles", () => {
    const dir = tempDir("comm-esc-");
    try {
      const manifestPath = manifestFile(dir, [
        "request_clarification", "report_blocker", "request_decision", "report_env_issue", "report_completion",
      ]);
      const replies = rpc(manifestPath, [
        call("request_clarification", { commentUrl: "https://github.com/o/r/issues/1#issuecomment-9" }),
        call("report_completion", {}),
      ]);
      expect(replies[0]!.error).toBeUndefined();
      expect(replies[1]!.error).toBeUndefined();
      expect((replies[1]!.result as { content: { text: string }[] }).content[0]!.text).toMatch(/run can settle/);
    } finally {
      cleanupAll([dir]);
    }
  });

  it("the workspace delivery guard blocks report_completion on the default branch and on an unpushed branch", () => {
    const dir = tempDir("guard-def-");
    const { workspace, origin } = initWorkspaceRepo("guard-def-");
    try {
      const manifestPath = manifestFile(dir, ["report_completion"]);
      const send = (requests: unknown[]) => rpc(manifestPath, requests, {
        CC_COMPLETION_GUARD: workspace,
        GIT_DEFAULT_BRANCH: "main",
      });
      const replies = send([call("report_completion", {})]);
      expect(replies[0]!.error!.code).toBe(-32602);
      expect(replies[0]!.error!.message).toMatch(/invalid 'workspace'.*default branch 'main'/);

      runGit(workspace, "checkout", "-b", "agent/1-fix");
      const unpushed = send([call("report_completion", {})]);
      expect(unpushed[0]!.error!.message).toMatch(/missing on origin or HEAD is unpushed/);
      void origin;
    } finally {
      cleanupAll([dir, workspace, origin]);
    }
  });

  it("the guard passes a pushed agent branch and still validates the payload after it", () => {
    const dir = tempDir("guard-push-");
    const { workspace, origin } = initWorkspaceRepo("guard-push-");
    try {
      runGit(workspace, "checkout", "-b", "agent/1-fix");
      runGit(workspace, "push", "-u", "origin", "agent/1-fix");
      const manifestPath = manifestFile(dir, ["report_pr_creation", "report_completion"]);
      const replies = rpc(manifestPath, [
        call("report_pr_creation", { prUrl: "https://github.com/o/r/pull/3" }),
        call("report_completion", {}),
      ], {
        CC_COMPLETION_GUARD: workspace,
        GIT_DEFAULT_BRANCH: "main",
      });
      expect((replies[0]!.result as { content: { text: string }[] }).content[0]!.text).toMatch(/Recorded: report_pr_creation/);
      expect((replies[1]!.result as { content: { text: string }[] }).content[0]!.text).toMatch(/Recorded: report_completion/);
    } finally {
      cleanupAll([dir, workspace, origin]);
    }
  });

  it("the guard fails closed when the workspace has no repository", () => {
    const dir = tempDir("guard-empty-");
    const ws = tempDir("guard-no-repo-");
    try {
      const manifestPath = manifestFile(dir, ["report_completion"]);
      const replies = rpc(manifestPath, [call("report_completion", {})], {
        CC_COMPLETION_GUARD: ws,
        GIT_DEFAULT_BRANCH: "main",
      });
      expect(replies[0]!.error!.code).toBe(-32602);
      expect(replies[0]!.error!.message).toMatch(/no git repository state/);
    } finally {
      cleanupAll([dir, ws]);
    }
  });

  it("without CC_COMPLETION_GUARD the delivery tools pass regardless of git state", () => {
    const dir = tempDir("guard-off-");
    const { workspace, origin } = initWorkspaceRepo("guard-off-");
    try {
      const manifestPath = manifestFile(dir, ["report_completion"]);
      const replies = rpc(manifestPath, [call("report_completion", {})]);
      expect(replies[0]!.error).toBeUndefined();
    } finally {
      cleanupAll([dir, workspace, origin]);
    }
  });

  it("serves the full conversation end to end over one process", () => {
    const dir = tempDir("comm-full-");
    try {
      const manifestPath = manifestFile(dir, ["report_progress"]);
      const replies = rpc(manifestPath, [
        { jsonrpc: "2.0", id: 1, method: "initialize", params: {} },
        listRequest,
        call("report_progress", { status: "implementing" }),
        call("report_progress", {}),
      ]);
      expect(replies).toHaveLength(4);
      expect((replies[0]!.result as { serverInfo: { name: string } }).serverInfo.name).toBe("communication-channel");
      expect(((replies[1]!.result as { tools: { name: string }[] }).tools).map((t) => t.name)).toEqual(["report_progress"]);
      expect((replies[2]!.result as { content: { text: string }[] }).content[0]!.text).toMatch(/Recorded: report_progress/);
      expect(replies[3]!.error!.code).toBe(-32602);
      expect(replies[3]!.error!.message).toMatch(/status/);
    } finally {
      cleanupAll([dir]);
    }
  });
});

function runGit(cwd: string, ...args: string[]): string {
  return execFileSync("git", ["-C", cwd, ...args], { encoding: "utf8" });
}
