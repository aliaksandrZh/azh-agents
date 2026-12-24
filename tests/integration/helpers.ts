import { createServer, type Server } from "node:http";
import { execFileSync, spawn } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { tmpdir } from "node:os";
import { fileURLToPath } from "node:url";

export const srcPath = (relative: string): string =>
  fileURLToPath(new URL(`../../src/${relative}`, import.meta.url));

export const BRIDGE = srcPath("bridge/cli.ts");
export const STUB = srcPath("stub/cli.ts");
export const MCP_SERVER = srcPath("mcp/cli.ts");
export const ENTRY = srcPath("entry/cli.ts");

export const INTEGRATION_ENABLED = process.env.AGENTS_INTEGRATION === "1";

export const BRIDGE_SETTINGS_ENV = {
  PI_MAX_LOG_MB: "50",
  BRIDGE_HTTP_DELIVERY_TIMEOUT_SECONDS: "30",
  BRIDGE_RETRY_BACKOFF_SECONDS: "1,2,4,8,16,30",
  BRIDGE_TERMINAL_RETRY_INTERVAL_SECONDS: "30",
  BRIDGE_EMPTY_SPOOL_POLL_INTERVAL_MS: "200",
  BRIDGE_RPC_COMMAND_TIMEOUT_MS: "60000",
  BRIDGE_STOP_SETTLE_WAIT_MS: "30000",
  BRIDGE_STDIN_GRACE_MS: "10000",
  BRIDGE_SIGTERM_GRACE_MS: "5000",
  BRIDGE_CHILD_PROCESS_POLL_INTERVAL_MS: "250",
  BRIDGE_CHILD_PROCESS_WAIT_INTERVAL_MS: "3000",
};

export function tempDir(prefix: string): string {
  return mkdtempSync(join(tmpdir(), prefix));
}

export function cleanupAll(dirs: string[]): void {
  for (const dir of dirs) rmSync(dir, { recursive: true, force: true });
}

export async function listen(server: Server): Promise<number> {
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => resolve());
  });
  const address = server.address();
  if (address === null || typeof address === "string") throw new Error("no tcp address");
  return address.port;
}

/** Minimal fake of the worker's events endpoint surface the Bridge touches. */
export interface FakeRuntimeApi {
  server: Server;
  cancelledBodies: Record<string, unknown>[];
  completedBodies: Record<string, unknown>[];
  failedBodies: Record<string, unknown>[];
  toolBodies: Record<string, unknown>[];
  eventBodies: Record<string, unknown>[];
  otherRoutes: string[];
  close(): Promise<void>;
}

export function fakeRuntimeApi(): FakeRuntimeApi {
  const cancelledBodies: Record<string, unknown>[] = [];
  const completedBodies: Record<string, unknown>[] = [];
  const failedBodies: Record<string, unknown>[] = [];
  const toolBodies: Record<string, unknown>[] = [];
  const eventBodies: Record<string, unknown>[] = [];
  const otherRoutes: string[] = [];
  const server = createServer((request, response) => {
    const respond = (status: number, body: unknown = {}) => {
      response.writeHead(status, { "content-type": "application/json" });
      response.end(JSON.stringify(body));
    };
    let raw = "";
    request.on("data", (chunk) => { raw += chunk; });
    request.on("end", () => {
      if (request.method === "POST" && request.url === "/events") {
        const parsed = JSON.parse(raw) as { route: string; body: Record<string, unknown> };
        if (parsed.route === "cancelled") cancelledBodies.push(parsed.body);
        else if (parsed.route === "completed") completedBodies.push(parsed.body);
        else if (parsed.route === "failed") failedBodies.push(parsed.body);
        else if (parsed.route === "tool") toolBodies.push(parsed.body);
        else if (parsed.route === "events") eventBodies.push(parsed.body);
        else otherRoutes.push(parsed.route);
        respond(202);
        return;
      }
      respond(200);
    });
  });
  return {
    server, cancelledBodies, completedBodies, failedBodies, toolBodies, eventBodies, otherRoutes,
    close: () => new Promise((resolve) => server.close(() => resolve())),
  };
}

export interface E2eDirs {
  workspace: string;
  sessionDir: string;
  logsDir: string;
  spoolDir: string;
  profileDir: string;
  tokenFile: string;
}

export function e2eDirs(): E2eDirs {
  const workspace = tempDir("ws-outcome-");
  const sessionDir = tempDir("session-outcome-");
  const logsDir = tempDir("logs-outcome-");
  const spoolDir = tempDir("spool-outcome-");
  const profileDir = tempDir("profile-outcome-");
  const tokenFile = join(tempDir("tok-outcome-"), "callback-token");
  writeFileSync(tokenFile, "per-run-callback-token");
  writeFileSync(join(dirname(tokenFile), "input.json"), JSON.stringify({}));
  return { workspace, sessionDir, logsDir, spoolDir, profileDir, tokenFile };
}

export function e2eCleanup(dirs: E2eDirs): void {
  cleanupAll([dirs.workspace, dirs.sessionDir, dirs.logsDir, dirs.spoolDir, dirs.profileDir, dirname(dirs.tokenFile)]);
}

export interface SpawnE2eOptions {
  runId: string;
  dirs: E2eDirs;
  port: number;
  behavior: string;
  forwardEvents?: string[];
  tools?: string[];
  manifest?: Record<string, unknown>;
  extraEnv?: NodeJS.ProcessEnv;
}

export function spawnE2eBridge(options: SpawnE2eOptions): ReturnType<typeof spawn> {
  const { runId, dirs, port, behavior, forwardEvents = [], tools, manifest, extraEnv = {} } = options;
  writeFileSync(join(dirs.profileDir, "agent.json"), JSON.stringify(
    manifest ?? { name: "stub", forward_progress_events: forwardEvents, tools: tools ?? ["report_progress", "report_pr_creation", "report_completion"] },
  ));
  return spawn(process.execPath, [BRIDGE], {
    env: {
      ...process.env,
      PI_RUN_ID: runId,
      PI_SESSION_ID: `sess-${runId}`,
      PI_CALLBACK_BASE_URL: `http://127.0.0.1:${port}`,
      PI_RUN_TOKEN: "per-run-callback-token",
      PI_INPUT_FILE: join(dirname(dirs.tokenFile), "input.json"),
      PI_CODING_AGENT_DIR: dirs.profileDir,
      PI_WORKSPACE: dirs.workspace,
      PI_SESSION_DIR: dirs.sessionDir,
      PI_LOGS_DIR: dirs.logsDir,
      PI_SPOOL_DIR: dirs.spoolDir,
      ...BRIDGE_SETTINGS_ENV,
      PI_AGENT_BIN: process.execPath,
      PI_AGENT_ARGS: STUB,
      STUB_BEHAVIOR: behavior,
      PI_HEARTBEAT_SECONDS: "300",
      PI_EVENT_CADENCE_SECONDS: "1",
      GIT_CLONE_REPO: "workflow-tests/fixture",
      ...extraEnv,
    },
    stdio: ["ignore", "pipe", "pipe"],
  });
}

export async function bridgeExit(bridge: ReturnType<typeof spawn>, ms = 30_000): Promise<number> {
  let stderr = "";
  bridge.stderr!.on("data", (chunk) => { stderr += chunk; });
  return await Promise.race([
    new Promise<number>((resolve) => bridge.on("exit", (code) => resolve(code ?? -1))),
    new Promise<number>((_, reject) => setTimeout(() => reject(new Error(`bridge did not exit; stderr: ${stderr}`)), ms).unref()),
  ]);
}

/** The `succeed` run's deterministic call plan (the completion mandate is never a tool callback). */
export function expectedToolRoute(runId: string): { eventId: string; toolName: string; args: Record<string, unknown> }[] {
  return [
    { eventId: `${runId}-tool-call-3`, toolName: "report_progress", args: { status: "implementing" } },
    { eventId: `${runId}-tool-call-4`, toolName: "report_pr_creation", args: { prUrl: "https://github.com/workflow-tests/fixture/pull/214" } },
  ];
}

export function runGit(cwd: string, ...args: string[]): string {
  return execFileSync("git", ["-C", cwd, ...args], { encoding: "utf8" });
}

export function initWorkspaceRepo(prefix: string): { workspace: string; origin: string } {
  const workspace = tempDir(prefix);
  const run = (...args: string[]) => execFileSync("git", ["-C", workspace, ...args], { encoding: "utf8" });
  run("init", "--initial-branch=main");
  run("config", "user.email", "t@t");
  run("config", "user.name", "t");
  writeFileSync(join(workspace, "README.md"), "# fixture\n");
  run("add", ".");
  run("commit", "-m", "init");
  const origin = tempDir(`${prefix}-origin-`);
  execFileSync("git", ["init", "--bare", origin], { encoding: "utf8" });
  execFileSync("git", ["-C", origin, "symbolic-ref", "HEAD", "refs/heads/main"], { encoding: "utf8" });
  run("remote", "add", "origin", origin);
  run("push", "-u", "origin", "main");
  return { workspace, origin };
}

export function exists(path: string): boolean {
  return existsSync(path);
}

export function readText(path: string): string {
  return readFileSync(path, "utf8");
}
