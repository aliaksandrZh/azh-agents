import { describe, expect, it } from "vitest";
import { createServer } from "node:http";
import { spawn, spawnSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync, writeFileSync, rmSync } from "node:fs";
import { dirname, join } from "node:path";
import {
  BRIDGE, STUB, INTEGRATION_ENABLED, tempDir, cleanupAll,
  fakeRuntimeApi, e2eDirs, e2eCleanup, spawnE2eBridge, bridgeExit, listen,
  expectedToolRoute, BRIDGE_SETTINGS_ENV, readText,
} from "./helpers.ts";

describe.skipIf(!INTEGRATION_ENABLED)("bridge end-to-end stop path", () => {
  it("signal observed → clear_queue/abort settle → terminal cancelled delivered", async () => {
    const runId = "stop-e2e-run";
    const workspace = tempDir("ws-e2e-");
    const sessionDir = tempDir("session-e2e-");
    const logsDir = tempDir("logs-e2e-");
    const spoolDir = tempDir("spool-e2e-");
    const tokenParent = tempDir("tok-e2e-");
    const inputFile = join(tokenParent, "input.json");
    writeFileSync(inputFile, JSON.stringify({}));

    const fake = fakeRuntimeApi();
    const port = await listen(fake.server);

    try {
      const bridge = spawn(process.execPath, [BRIDGE], {
        env: {
          ...process.env,
          PI_RUN_ID: runId,
          PI_SESSION_ID: `sess-${runId}`,
          PI_CALLBACK_BASE_URL: `http://127.0.0.1:${port}`,
          PI_RUN_TOKEN: "per-run-callback-token",
          PI_INPUT_FILE: inputFile,
          PI_WORKSPACE: workspace,
          PI_SESSION_DIR: sessionDir,
          PI_LOGS_DIR: logsDir,
          PI_SPOOL_DIR: spoolDir,
          ...BRIDGE_SETTINGS_ENV,
          PI_AGENT_BIN: process.execPath,
          PI_AGENT_ARGS: STUB,
          STUB_BEHAVIOR: "hang",
          PI_HEARTBEAT_SECONDS: "300",
          PI_EVENT_CADENCE_SECONDS: "1",
        },
        stdio: ["ignore", "pipe", "pipe"],
      });
      let bridgeStderr = "";
      bridge.stderr!.on("data", (chunk) => { bridgeStderr += chunk; });

      const stopTimer = setTimeout(() => bridge.kill("SIGTERM"), 5_000);
      const exitCode = await Promise.race([
        new Promise<number>((resolve) => bridge.on("exit", (code) => resolve(code ?? -1))),
        new Promise<number>((_, reject) => setTimeout(() => reject(new Error(`bridge did not exit; stderr: ${bridgeStderr}`)), 30_000).unref()),
      ]);
      clearTimeout(stopTimer);

      expect(exitCode).toBe(0);
      expect(fake.cancelledBodies).toHaveLength(1);
      expect(fake.completedBodies).toEqual([]);
      const cancelled = fake.cancelledBodies[0]!;
      expect(cancelled.eventId).toBe(`evt-sess-${runId}-${runId}-cancelled`);
      expect(cancelled.sessionId).toBe(`sess-${runId}`);
      expect(cancelled.reason).toBe("container stopped");
      expect(String(cancelled.sessionFilePath)).toMatch(/\.jsonl$/);
      const session = readText(join(sessionDir, `sess-${runId}.jsonl`));
      expect(session).toMatch(/"aborted":true/);
      expect(existsSync(join(spoolDir, ".terminal-delivered"))).toBe(true);
    } finally {
      await fake.close();
      cleanupAll([workspace, sessionDir, logsDir, spoolDir, tokenParent]);
    }
  });
});

describe.skipIf(!INTEGRATION_ENABLED)("bridge end-to-end communication-tool wire", () => {
  it("each completed communication call becomes one `tool` callback with the deterministic eventId", async () => {
    const runId = "tool-route-e2e-run";
    const dirs = e2eDirs();
    const fake = fakeRuntimeApi();
    const port = await listen(fake.server);
    try {
      const exitCode = await bridgeExit(spawnE2eBridge({ runId, dirs, port, behavior: "succeed" }));
      expect(exitCode).toBe(0);
      expect(fake.failedBodies).toEqual([]);
      expect(fake.completedBodies).toHaveLength(1);
      const received = fake.toolBodies.map(({ eventId, occurredAt, toolName, args }) =>
        ({ eventId, occurredAt, toolName, args }));
      expect(received).toHaveLength(2);
      expect(received.map((r) => r.toolName)).toEqual(["report_progress", "report_pr_creation"]);
      for (const [i, expected] of expectedToolRoute(runId).entries()) {
        expect(received[i]!.eventId).toBe(expected.eventId);
        expect(received[i]!.toolName).toBe(expected.toolName);
        expect(received[i]!.args).toEqual(expected.args);
        expect(typeof received[i]!.occurredAt).toBe("string");
      }
    } finally {
      await fake.close();
      e2eCleanup(dirs);
    }
  });

  it("a GUID-shaped PI_RUN_ID scopes every eventId", async () => {
    const runId = "0a1b2c3d4e5f60718293a4b5c6d7e8f9";
    const dirs = e2eDirs();
    const fake = fakeRuntimeApi();
    const port = await listen(fake.server);
    try {
      const exitCode = await bridgeExit(spawnE2eBridge({ runId, dirs, port, behavior: "succeed" }));
      expect(exitCode).toBe(0);
      expect(fake.failedBodies).toEqual([]);
      expect(fake.toolBodies.map((b) => b.eventId)).toEqual([
        `${runId}-tool-call-3`,
        `${runId}-tool-call-4`,
      ]);
      const terminal = fake.completedBodies[0]!;
      expect(terminal.eventId).toBe(`evt-sess-${runId}-${runId}-terminal`);
      expect(terminal.sessionId).toBe(`sess-${runId}`);
    } finally {
      await fake.close();
      e2eCleanup(dirs);
    }
  });

  it("an isError-ended call produces NO `tool` callback — its corrected retry does", async () => {
    const runId = "bad-payload-tool-route-run";
    const dirs = e2eDirs();
    const fake = fakeRuntimeApi();
    const port = await listen(fake.server);
    try {
      const exitCode = await bridgeExit(spawnE2eBridge({ runId, dirs, port, behavior: "bad_payload" }));
      expect(exitCode).toBe(0);
      expect(fake.completedBodies).toHaveLength(1);
      expect(fake.toolBodies.map((b) => b.eventId)).toEqual([
        `${runId}-tool-call-4`,
        `${runId}-tool-call-5`,
      ]);
      expect(fake.toolBodies[0]!.toolName).toBe("report_progress");
      expect(Object.keys(fake.toolBodies[0]!.args as Record<string, unknown>).sort()).toEqual(["status"]);
    } finally {
      await fake.close();
      e2eCleanup(dirs);
    }
  });

  it("ordinary tool calls stay on route `events` and never get a `tool` callback", async () => {
    const runId = "ordinary-tools-tool-route-run";
    const dirs = e2eDirs();
    const fake = fakeRuntimeApi();
    const port = await listen(fake.server);
    try {
      const exitCode = await bridgeExit(spawnE2eBridge({
        runId, dirs, port, behavior: "succeed",
        forwardEvents: ["tool_started", "tool_completed"],
      }));
      expect(exitCode).toBe(0);
      const started = fake.eventBodies.filter((b) => b.type === "tool_started").map((b) => (b.payload as { toolName: string }).toolName);
      const completed = fake.eventBodies.filter((b) => b.type === "tool_completed").map((b) => (b.payload as { toolName: string }).toolName);
      expect(started).toContain("bash");
      expect(started).toContain("mcp__reference__read_doc");
      expect(completed).toContain("bash");
      expect(completed).toContain("mcp__reference__read_doc");
      expect(fake.toolBodies.map((b) => b.toolName).sort()).toEqual(["report_pr_creation", "report_progress"]);
      expect(fake.toolBodies.some((b) => b.toolName === "bash" || b.toolName === "read_doc")).toBe(false);
    } finally {
      await fake.close();
      e2eCleanup(dirs);
    }
  });

  it("the manifest `tools` array gates the callbacks", async () => {
    const runId = "manifest-tools-gate-run";
    const dirs = e2eDirs();
    const fake = fakeRuntimeApi();
    const port = await listen(fake.server);
    try {
      const exitCode = await bridgeExit(spawnE2eBridge({
        runId, dirs, port, behavior: "succeed",
        tools: ["report_progress", "report_completion"],
      }));
      expect(exitCode).toBe(0);
      expect(fake.completedBodies).toHaveLength(1);
      expect(fake.toolBodies.map((b) => b.toolName)).toEqual(["report_progress"]);
      expect(fake.toolBodies[0]!.eventId).toBe(`${runId}-tool-call-3`);
    } finally {
      await fake.close();
      e2eCleanup(dirs);
    }
  });

  it("a manifest-LISTED context tool's call stays off route `tool` — the catalog classifies", async () => {
    const runId = "context-tool-listed-tool-route-run";
    const dirs = e2eDirs();
    const fake = fakeRuntimeApi();
    const port = await listen(fake.server);
    try {
      const exitCode = await bridgeExit(spawnE2eBridge({
        runId, dirs, port, behavior: "succeed",
        tools: ["read_doc", "report_progress", "report_pr_creation", "report_completion"],
      }));
      expect(exitCode).toBe(0);
      expect(fake.failedBodies).toEqual([]);
      expect(fake.completedBodies).toHaveLength(1);
      expect(fake.toolBodies.map((b) => b.toolName)).toEqual(["report_progress", "report_pr_creation"]);
    } finally {
      await fake.close();
      e2eCleanup(dirs);
    }
  });

  it("bridge restart mid-run: the spool redelivers `tool` callbacks verbatim and the re-run repeats the same eventIds", async () => {
    const runId = "restart-tool-route-run";
    const dirs = e2eDirs();

    let releaseHold: (body: Record<string, unknown>) => void = () => {};
    const firstToolBody = new Promise<Record<string, unknown>>((resolve) => { releaseHold = resolve; });
    const gate = createServer((request, response) => {
      let raw = "";
      request.on("data", (chunk) => { raw += chunk; });
      request.on("end", () => {
        const parsed = JSON.parse(raw) as { route: string; body: Record<string, unknown> };
        if (parsed.route === "tool") {
          releaseHold(parsed.body);
          releaseHold = () => {};
          return;
        }
        response.writeHead(202, { "content-type": "application/json" });
        response.end("{}");
      });
    });
    const port1 = await listen(gate);

    try {
      const bridge1 = spawnE2eBridge({ runId, dirs, port: port1, behavior: "succeed" });
      const heldBody = await Promise.race([
        firstToolBody,
        new Promise<never>((_, reject) => setTimeout(() => reject(new Error("no tool callback arrived")), 20_000).unref()),
      ]);
      expect(heldBody.eventId).toBe(`${runId}-tool-call-3`);
      expect(heldBody.toolName).toBe("report_progress");
      await new Promise((resolve) => setTimeout(resolve, 1_500));
      bridge1.kill("SIGKILL");
      await new Promise<void>((resolve) => bridge1.on("exit", () => resolve()));
      gate.close();
      releaseHold({});

      const fake = fakeRuntimeApi();
      const port2 = await listen(fake.server);
      try {
        const exitCode = await bridgeExit(spawnE2eBridge({ runId, dirs, port: port2, behavior: "succeed" }));
        expect(exitCode).toBe(0);
        expect(fake.failedBodies).toEqual([]);
        expect(fake.completedBodies.length).toBeGreaterThanOrEqual(1);
        expect(fake.toolBodies[0]).toEqual(heldBody);
        const pendingToolBodies = readdirSync(dirs.spoolDir)
          .filter((name) => /^\d+-.*\.json$/.test(name))
          .map((name) => JSON.parse(readFileSync(join(dirs.spoolDir, name), "utf8")))
          .filter((entry) => (entry as { route: string }).route === "tool")
          .map((entry) => (entry as { body: Record<string, unknown> }).body);
        const ids = [...fake.toolBodies, ...pendingToolBodies].map((b) => b.eventId);
        expect([...new Set(ids)].sort()).toEqual(expectedToolRoute(runId).map((e) => e.eventId).sort());
        for (const expected of expectedToolRoute(runId)) {
          expect(ids.filter((id) => id === expected.eventId)).toHaveLength(2);
        }
      } finally {
        await fake.close();
      }
    } finally {
      gate.close();
      e2eCleanup(dirs);
    }
  });
});

describe.skipIf(!INTEGRATION_ENABLED)("bridge end-to-end completion mandate", () => {
  it("the observed report_completion settles the run completed with summary, git facts and session path", async () => {
    const runId = "completion-e2e-run";
    const dirs = e2eDirs();
    const fake = fakeRuntimeApi();
    const port = await listen(fake.server);
    try {
      const exitCode = await bridgeExit(spawnE2eBridge({ runId, dirs, port, behavior: "succeed" }));
      expect(exitCode).toBe(0);
      expect(fake.failedBodies).toEqual([]);
      expect(fake.completedBodies).toHaveLength(1);
      const completed = fake.completedBodies[0]!;
      expect(completed.eventId).toBe(`evt-sess-${runId}-${runId}-terminal`);
      expect(completed.sessionId).toBe(`sess-${runId}`);
      expect(String(completed.sessionFilePath)).toMatch(/\.jsonl$/);
      const result = completed.result as { summary: string; branch: string; commitSha: string };
      expect(typeof result.summary).toBe("string");
      expect(result.summary.length).toBeGreaterThan(0);
      expect(result.branch).toBe("agent/pipe-stub");
      expect(result.commitSha).toMatch(/^[0-9a-f]{40}$/);
      expect("artifacts" in result).toBe(false);
      expect("outcome" in completed).toBe(false);
    } finally {
      await fake.close();
      e2eCleanup(dirs);
    }
  });

  it("a settle without report_completion is nudged once, exhausted nudges fail the run with outcome_missing", async () => {
    const runId = "completion-missing-e2e-run";
    const dirs = e2eDirs();
    const fake = fakeRuntimeApi();
    const port = await listen(fake.server);
    try {
      const exitCode = await bridgeExit(spawnE2eBridge({
        runId, dirs, port, behavior: "no_completion",
        forwardEvents: ["agent_settled"],
        extraEnv: {
          STUB_STAY_ALIVE: "true",
          PI_COMPLETION_NUDGES: "1",
        },
      }));
      expect(exitCode).toBe(0);
      expect(fake.completedBodies).toEqual([]);
      expect(fake.failedBodies).toHaveLength(1);
      expect((fake.failedBodies[0]!.error as { code: string }).code).toBe("outcome_missing");
      const settles = fake.eventBodies.filter((b) => b.type === "agent_settled");
      expect(settles).toHaveLength(2);
    } finally {
      await fake.close();
      e2eCleanup(dirs);
    }
  });

  it("a permission-denied report_completion fails immediately with required_permission_denied", async () => {
    const runId = "completion-denied-e2e-run";
    const dirs = e2eDirs();
    const fake = fakeRuntimeApi();
    const port = await listen(fake.server);
    try {
      const exitCode = await bridgeExit(spawnE2eBridge({
        runId, dirs, port, behavior: "permission_denied", forwardEvents: ["agent_settled"],
      }));
      expect(exitCode).toBe(0);
      expect(fake.completedBodies).toEqual([]);
      expect(fake.failedBodies).toHaveLength(1);
      const error = fake.failedBodies[0]!.error as { code: string; message: string };
      expect(error.code).toBe("required_permission_denied");
      expect(error.message).toMatch(/report_completion/);
      expect(fake.eventBodies.filter((b) => b.type === "agent_settled")).toHaveLength(1);
    } finally {
      await fake.close();
      e2eCleanup(dirs);
    }
  });
});

describe.skipIf(!INTEGRATION_ENABLED)("bridge end-to-end forward_progress_events", () => {
  it("only the listed types reach route `events`, the rest never leaves the bridge", async () => {
    const runId = "forward-events-run";
    const dirs = e2eDirs();
    const fake = fakeRuntimeApi();
    const port = await listen(fake.server);
    try {
      const exitCode = await bridgeExit(spawnE2eBridge({
        runId, dirs, port, behavior: "succeed", forwardEvents: ["tool_started", "agent_settled"],
      }));
      expect(exitCode).toBe(0);
      expect(fake.failedBodies).toEqual([]);
      expect(fake.completedBodies).toHaveLength(1);
      expect([...new Set(fake.eventBodies.map((b) => b.type))].sort()).toEqual(["agent_settled", "tool_started"]);
      expect(fake.toolBodies.map((b) => b.toolName).sort()).toEqual(["report_pr_creation", "report_progress"]);
    } finally {
      await fake.close();
      e2eCleanup(dirs);
    }
  });

  it("an empty list forwards NOTHING on route `events` — routes `tool`/`completed` always pass", async () => {
    const runId = "forward-events-empty-run";
    const dirs = e2eDirs();
    const fake = fakeRuntimeApi();
    const port = await listen(fake.server);
    try {
      const exitCode = await bridgeExit(spawnE2eBridge({
        runId, dirs, port, behavior: "succeed", forwardEvents: [],
      }));
      expect(exitCode).toBe(0);
      expect(fake.failedBodies).toEqual([]);
      expect(fake.eventBodies).toEqual([]);
      expect(fake.toolBodies.map((b) => b.toolName).sort()).toEqual(["report_pr_creation", "report_progress"]);
      expect(fake.completedBodies).toHaveLength(1);
    } finally {
      await fake.close();
      e2eCleanup(dirs);
    }
  });

  it("a missing or non-array field forwards nothing on route `events`", async () => {
    const runId = "forward-events-invalid-run";
    const dirs = e2eDirs();
    const fake = fakeRuntimeApi();
    const port = await listen(fake.server);
    try {
      const exitCode = await bridgeExit(spawnE2eBridge({
        runId, dirs, port, behavior: "succeed",
        manifest: { name: "stub", forward_progress_events: "tool_started" },
      }));
      expect(exitCode).toBe(0);
      expect(fake.eventBodies).toEqual([]);
      expect(fake.completedBodies).toHaveLength(1);
    } finally {
      await fake.close();
      e2eCleanup(dirs);
    }
  });

  it("an unlisted entry redelivered from an earlier lifetime is dropped at the send boundary", async () => {
    const runId = "forward-events-redelivery-run";
    const dirs = e2eDirs();
    writeFileSync(join(dirs.spoolDir, "000001-stale-unlisted.json"), JSON.stringify({
      id: "stale-unlisted", route: "events",
      body: { eventId: "stale-unlisted", type: "agent_started", occurredAt: "t0", payload: {} },
    }));
    writeFileSync(join(dirs.spoolDir, "000002-stale-listed.json"), JSON.stringify({
      id: "stale-listed", route: "events",
      body: { eventId: "stale-listed", type: "tool_started", occurredAt: "t0", payload: { toolName: "bash" } },
    }));
    const fake = fakeRuntimeApi();
    const port = await listen(fake.server);
    try {
      const exitCode = await bridgeExit(spawnE2eBridge({
        runId, dirs, port, behavior: "mcp_failed", forwardEvents: ["tool_started"],
      }));
      expect(exitCode).toBe(0);
      expect(fake.eventBodies.map((b) => b.eventId)).toEqual(["stale-listed"]);
      expect(fake.eventBodies[0]!.type).toBe("tool_started");
      expect(fake.failedBodies).toHaveLength(1);
      expect((fake.failedBodies[0]!.error as { code: string }).code).toBe("mcp_unavailable");
    } finally {
      await fake.close();
      e2eCleanup(dirs);
    }
  });
});

describe.skipIf(!INTEGRATION_ENABLED)("bridge /mcp status probe", () => {
  it("a failed server fails the run before the task prompt, with pi's full reason", async () => {
    const runId = "mcp-probe-run";
    const dirs = e2eDirs();
    const fake = fakeRuntimeApi();
    const port = await listen(fake.server);
    try {
      const exitCode = await bridgeExit(spawnE2eBridge({ runId, dirs, port, behavior: "mcp_failed" }));
      expect(exitCode).toBe(0);
      expect(fake.completedBodies).toEqual([]);
      expect(fake.cancelledBodies).toEqual([]);
      expect(fake.failedBodies).toHaveLength(1);
      const failed = fake.failedBodies[0]!;
      const error = failed.error as { code: string; message: string };
      expect(error.code).toBe("mcp_unavailable");
      expect(error.message).toMatch(/pi \/mcp reports/);
      expect(error.message).toMatch(/github: failed \(direct\)/);
      expect(error.message).toMatch(/Connection closed/);
      expect(error.message).toMatch(/boom: the stub mcp server died \(exit 1\)/);
      expect(existsSync(join(dirs.workspace, "artifacts"))).toBe(false);
      expect(existsSync(join(dirs.spoolDir, ".terminal-delivered"))).toBe(true);
    } finally {
      await fake.close();
      e2eCleanup(dirs);
    }
  });
});

describe.skipIf(!INTEGRATION_ENABLED)("bridge end-to-end worker loop", () => {
  it("clarify → spec + decision gate → implement across three continuation Runs", async () => {
    const workspace = tempDir("ws-loop-");
    const sessionDir = tempDir("session-loop-");
    const profileDir = tempDir("profile-loop-");
    const tokenParent = tempDir("tok-loop-");
    const inputPath = join(tokenParent, "input.json");
    const fake = fakeRuntimeApi();
    const port = await listen(fake.server);

    try {
      const tools = ["report_progress", "request_clarification",
        "request_decision", "report_pr_creation", "report_completion"];
      const spawnLoopRun = (runId: string, command: string) => {
        writeFileSync(inputPath, JSON.stringify({ command }));
        return spawnE2eBridge({
          runId, port, behavior: "worker_loop", tools,
          dirs: {
            workspace, sessionDir, profileDir, tokenFile: inputPath,
            logsDir: tempDir("logs-loop-"),
            spoolDir: tempDir("spool-loop-"),
          },
          extraEnv: {
            PI_SESSION_ID: "sess-worker-loop",
            STUB_SPEC_APPROVAL: "true",
            GIT_CLONE_REPO: "workflow-tests/fixture",
          },
        });
      };

      const exit1 = await bridgeExit(spawnLoopRun("worker-loop-r1", "start"));
      const exit2 = await bridgeExit(spawnLoopRun("worker-loop-r2", "the interview answer"));
      const exit3 = await bridgeExit(spawnLoopRun("worker-loop-r3", "approved — implement"));

      expect(exit1).toBe(0);
      expect(exit2).toBe(0);
      expect(exit3).toBe(0);
      expect(fake.failedBodies).toEqual([]);
      expect(fake.completedBodies).toHaveLength(3);

      const byRun = (runId: string) => fake.toolBodies
        .filter((b) => String(b.eventId).startsWith(`${runId}-tool-`));
      expect(byRun("worker-loop-r1").map((b) => b.toolName)).toEqual(["report_progress", "request_clarification"]);
      expect(byRun("worker-loop-r1")[0]!.args).toEqual({ status: "grilling" });
      expect(byRun("worker-loop-r2").map((b) => b.toolName)).toEqual(["report_progress", "request_decision"]);
      expect(byRun("worker-loop-r3").map((b) => b.toolName)).toEqual(["report_progress", "report_pr_creation"]);
      expect(byRun("worker-loop-r3").find((b) => b.toolName === "report_pr_creation")!.args)
        .toEqual({ prUrl: "https://github.com/workflow-tests/fixture/pull/214" });
      expect(byRun("worker-loop-r2").find((b) => b.toolName === "request_decision")!.args)
        .toEqual({ commentUrl: "https://github.com/stub/fake/issues/1#issuecomment-2" });
    } finally {
      await fake.close();
      cleanupAll([workspace, sessionDir, profileDir, tokenParent]);
    }
  });

  it("a crash without settling reports runtime_failure with the agent exit code", async () => {
    const runId = "crash-e2e-run";
    const dirs = e2eDirs();
    const fake = fakeRuntimeApi();
    const port = await listen(fake.server);
    try {
      const exitCode = await bridgeExit(spawnE2eBridge({ runId, dirs, port, behavior: "fail" }));
      expect(exitCode).toBe(0);
      expect(fake.completedBodies).toEqual([]);
      expect(fake.failedBodies).toHaveLength(1);
      const error = fake.failedBodies[0]!.error as { code: string; message: string };
      expect(error.code).toBe("runtime_failure");
      expect(error.message).toMatch(/agent process exited \(code 3\)/);
    } finally {
      await fake.close();
      e2eCleanup(dirs);
    }
  });

  it("missing required env fails loudly with exit code 4", async () => {
    const dirs = e2eDirs();
    const { PI_SESSION_ID: _s, PI_CALLBACK_BASE_URL: _b, PI_RUN_TOKEN: _t, ...hostEnv } = process.env;
    try {
      const result = spawnSync(process.execPath, [BRIDGE], {
        env: { ...hostEnv, PI_RUN_ID: "x" },
        encoding: "utf8",
      });
      expect(result.status).toBe(4);
      expect(result.stderr).toMatch(/required env:.*PI_SESSION_ID/);
    } finally {
      e2eCleanup(dirs);
    }
  });
});

describe.skipIf(!INTEGRATION_ENABLED)("bridge log trio", () => {
  it("captures the run's stdout, stderr and bridge log in the per-Run logs dir", async () => {
    const runId = "logs-e2e-run";
    const dirs = e2eDirs();
    const fake = fakeRuntimeApi();
    const port = await listen(fake.server);
    try {
      const exitCode = await bridgeExit(spawnE2eBridge({ runId, dirs, port, behavior: "succeed" }));
      expect(exitCode).toBe(0);
      expect(readText(join(dirs.logsDir, "stdout.log"))).toMatch(/"type":"agent_start"/);
      expect(readText(join(dirs.logsDir, "bridge.log"))).toMatch(/route-events forward allow-list/);
    } finally {
      await fake.close();
      e2eCleanup(dirs);
    }
  });

  it("the terminal delivery marker is written by the spool callback", async () => {
    const runId = "marker-e2e-run";
    const dirs = e2eDirs();
    const fake = fakeRuntimeApi();
    const port = await listen(fake.server);
    try {
      await bridgeExit(spawnE2eBridge({ runId, dirs, port, behavior: "succeed" }));
      const marker = readText(join(dirs.spoolDir, ".terminal-delivered"));
      expect(marker).toMatch(/^\d{4}-\d{2}-\d{2}T/);
    } finally {
      await fake.close();
      e2eCleanup(dirs);
    }
  });
});

describe.skipIf(!INTEGRATION_ENABLED)("bridge tool route with delivery guard hints", () => {
  it("route-tool args carry the tool_execution_start args verbatim", async () => {
    const runId = "args-verbatim-run";
    const dirs = e2eDirs();
    const fake = fakeRuntimeApi();
    const port = await listen(fake.server);
    try {
      await bridgeExit(spawnE2eBridge({
        runId, dirs, port, behavior: "escalate",
        tools: ["report_progress", "report_blocker", "report_pr_creation", "report_completion"],
      }));
      const blocker = fake.toolBodies.find((b) => b.toolName === "report_blocker")!;
      expect(blocker.args).toEqual({ commentUrl: "https://github.com/stub/fake/issues/1#issuecomment-3" });
    } finally {
      await fake.close();
      e2eCleanup(dirs);
    }
  });
});
