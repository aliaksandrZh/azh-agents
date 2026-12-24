import { describe, expect, it } from "vitest";
import { spawn, spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { STUB, INTEGRATION_ENABLED, tempDir, cleanupAll, readText } from "./helpers.ts";
import { EventMapper, isSuccessfulToolEnd, normalizeToolName } from "../../src/bridge/event-mapper.ts";

describe.skipIf(!INTEGRATION_ENABLED)("stub agent CLI (real process)", () => {
  it("answers one prompt with the mapped event set and settles", () => {
    const workspace = tempDir("ws-stub-");
    const sessionDir = tempDir("session-");
    try {
      const child = spawnSync(process.execPath, [STUB, "--session-dir", sessionDir, "--session-id", "run-1"], {
        env: { ...process.env, STUB_BEHAVIOR: "succeed", PI_WORKSPACE: workspace },
        input: '{"type":"prompt","message":"do a thing"}\n',
        encoding: "utf8",
      });
      expect(child.status, child.stderr).toBe(0);
      const records = child.stdout.split("\n").filter(Boolean).map((line) => JSON.parse(line));
      expect(records.map((record) => record.type)).toEqual([
        "response",
        "agent_start", "turn_start", "message_update",
        "tool_execution_start", "tool_execution_end",
        "tool_execution_start", "tool_execution_end",
        "tool_execution_start", "tool_execution_update", "tool_execution_end",
        "tool_execution_start", "tool_execution_end",
        "turn_end", "agent_settled",
      ]);
      const accepted = records[0]!;
      expect(accepted.command).toBe("prompt");
      expect(accepted.success).toBe(true);
      expect(accepted.data).toEqual({ disposition: "started" });
      const streamRecords = records.filter((record) => record.type !== "response");
      expect(streamRecords.every((record) => !("data" in record))).toBe(true);
      const delta = records.find((record) => record.type === "message_update")!;
      expect(delta.assistantMessageEvent).toEqual({
        type: "text_delta", contentIndex: 0,
        delta: "Analyzing the received prompt and working the result (stub).",
      });
      const toolCalls = records.filter((record) => record.type === "tool_execution_start");
      expect(toolCalls.map((record) => record.toolName)).toEqual([
        "bash",
        "mcp__reference__read_doc",
        "mcp__communication__report_progress",
        "mcp__communication__report_completion",
      ]);
      expect(toolCalls[3]!.args).toEqual({});
      const ends = records.filter((record) => record.type === "tool_execution_end");
      expect(ends.every((record) => record.isError === false && !("status" in record))).toBe(true);
      expect(existsSync(join(workspace, "result.json"))).toBe(false);
      expect(existsSync(join(workspace, "artifacts", "summary.md"))).toBe(true);
      expect(existsSync(join(sessionDir, "run-1.jsonl"))).toBe(true);
    } finally {
      cleanupAll([workspace, sessionDir]);
    }
  });

  it("the succeed stream maps through the EventMapper without dual-shape help", () => {
    const workspace = tempDir("ws-stub-mapper-");
    try {
      const child = spawnSync(process.execPath, [STUB, "--session-dir", tempDir("s-mapper-"), "--session-id", "run-1"], {
        env: { ...process.env, STUB_BEHAVIOR: "succeed", PI_WORKSPACE: workspace },
        input: '{"type":"prompt","message":"do a thing"}\n',
        encoding: "utf8",
      });
      expect(child.status, child.stderr).toBe(0);
      const emitted: { type: string; payload: Record<string, unknown> }[] = [];
      const mapper = new EventMapper((entry) => emitted.push(entry.body), 5);
      for (const line of child.stdout.split("\n").filter(Boolean)) mapper.onLine(line);
      expect(mapper.settled).toBe(true);
      expect(emitted.map((e) => e.type)).toEqual([
        "agent_started", "turn_started", "assistant_output",
        "tool_started", "tool_completed",
        "tool_started", "tool_completed",
        "tool_started", "tool_progress", "tool_completed",
        "tool_started", "tool_completed",
        "turn_completed", "agent_settled",
      ]);
      expect(emitted.find((e) => e.type === "assistant_output")!.payload)
        .toEqual({ text: "Analyzing the received prompt and working the result (stub)." });
      const names = new Set<string>();
      for (const body of emitted)
        if (body.type === "tool_completed" && isSuccessfulToolEnd(body.payload))
          names.add(normalizeToolName(body.payload.toolName)!);
      expect([...names].sort()).toEqual(["bash", "read_doc", "report_completion", "report_progress"]);
    } finally {
      cleanupAll([workspace]);
    }
  });

  it("no_completion settles the work WITHOUT report_completion (the nudge lever)", () => {
    const workspace = tempDir("ws-nocomp-");
    try {
      const child = spawnSync(process.execPath, [STUB, "--session-dir", tempDir("s-nocomp-"), "--session-id", "run-1"], {
        env: { ...process.env, STUB_BEHAVIOR: "no_completion", PI_WORKSPACE: workspace },
        input: '{"type":"prompt","message":"do a thing"}\n',
        encoding: "utf8",
      });
      expect(child.status, child.stderr).toBe(0);
      const records = child.stdout.split("\n").filter(Boolean).map((line) => JSON.parse(line));
      expect(records.filter((record) => record.type === "tool_execution_start").map((record) => record.toolName)).toEqual([
        "bash", "mcp__reference__read_doc", "mcp__communication__report_progress",
      ]);
      expect(records.some((record) => record.toolName === "mcp__communication__report_completion")).toBe(false);
      expect(records.some((record) => record.type === "agent_settled")).toBe(true);
      expect(existsSync(join(workspace, "artifacts", "summary.md"))).toBe(true);
    } finally {
      cleanupAll([workspace]);
    }
  });

  it("escalate reports report_blocker, then the mandatory report_completion", () => {
    const workspace = tempDir("ws-esc-");
    try {
      const child = spawnSync(process.execPath, [STUB, "--session-dir", tempDir("s-esc-"), "--session-id", "run-1"], {
        env: { ...process.env, STUB_BEHAVIOR: "escalate", PI_WORKSPACE: workspace },
        input: '{"type":"prompt","message":"do a thing"}\n',
        encoding: "utf8",
      });
      expect(child.status, child.stderr).toBe(0);
      const records = child.stdout.split("\n").filter(Boolean).map((line) => JSON.parse(line));
      expect(records.filter((record) => record.type === "tool_execution_start").map((record) => record.toolName)).toEqual([
        "bash", "mcp__reference__read_doc", "mcp__communication__report_progress",
        "mcp__communication__report_blocker", "mcp__communication__report_completion",
      ]);
      const blocker = records.find((record) => record.type === "tool_execution_start"
        && record.toolName === "mcp__communication__report_blocker")!;
      expect(Object.keys(blocker.args).sort()).toEqual(["commentUrl"]);
      expect(records.filter((record) => record.type === "tool_execution_end").every((record) => record.isError === false)).toBe(true);
    } finally {
      cleanupAll([workspace]);
    }
  });

  it("bad_payload: the isError end is observed but never a completed call", () => {
    const workspace = tempDir("ws-bad-");
    try {
      const child = spawnSync(process.execPath, [STUB, "--session-dir", tempDir("s-bad-"), "--session-id", "run-1"], {
        env: { ...process.env, STUB_BEHAVIOR: "bad_payload", PI_WORKSPACE: workspace },
        input: '{"type":"prompt","message":"do a thing"}\n',
        encoding: "utf8",
      });
      expect(child.status, child.stderr).toBe(0);
      const emitted: { type: string; payload: Record<string, unknown> }[] = [];
      const mapper = new EventMapper((entry) => emitted.push(entry.body), 5);
      for (const line of child.stdout.split("\n").filter(Boolean)) mapper.onLine(line);
      const badEnd = emitted.find((e) => e.type === "tool_completed"
        && e.payload.toolName === "mcp__communication__report_progress")!;
      expect(badEnd.payload.isError).toBe(true);
      const names = new Set<string>();
      for (const body of emitted)
        if (body.type === "tool_completed" && isSuccessfulToolEnd(body.payload))
          names.add(normalizeToolName(body.payload.toolName)!);
      expect([...names].sort()).toEqual(["bash", "read_doc", "report_completion", "report_progress"]);
      expect(isSuccessfulToolEnd(badEnd.payload)).toBe(false);
    } finally {
      cleanupAll([workspace]);
    }
  });

  it("handshake: get_state echoes the discovered session file, then the prompt resolves", () => {
    const sessionDir = tempDir("session-handshake-");
    const workspace = tempDir("ws-hs-");
    try {
      const child = spawnSync(process.execPath, [STUB, "--session-dir", sessionDir, "--session-id", "handshake-1"], {
        env: { ...process.env, STUB_BEHAVIOR: "succeed", PI_WORKSPACE: workspace },
        input: '{"id":"req-1","type":"get_state"}\n{"id":"req-2","type":"prompt","message":"go"}\n',
        encoding: "utf8",
      });
      expect(child.status, child.stderr).toBe(0);
      const records = child.stdout.split("\n").filter(Boolean).map((line) => JSON.parse(line));
      const state = records.find((r) => r.type === "response" && r.command === "get_state")!;
      expect(state.success).toBe(true);
      expect(state.id).toBe("req-1");
      expect(state.data.sessionId).toBe("handshake-1");
      expect(state.data.sessionFile).toBe(join(sessionDir, "handshake-1.jsonl"));
      const accepted = records.find((r) => r.type === "response" && r.command === "prompt")!;
      expect(accepted.id).toBe("req-2");
      expect(accepted.data.disposition).toBe("started");
    } finally {
      cleanupAll([workspace, sessionDir]);
    }
  });

  it("crash behavior: fail reports an error line and exits non-zero", () => {
    const workspace = tempDir("ws-fail-");
    try {
      const child = spawnSync(process.execPath, [STUB, "--session-dir", tempDir("s-fail-"), "--session-id", "r"], {
        env: { ...process.env, STUB_BEHAVIOR: "fail", PI_WORKSPACE: workspace },
        input: '{"type":"prompt","message":"do a thing"}\n',
        encoding: "utf8",
      });
      expect(child.status).toBe(3);
      const errorLine = child.stdout.split("\n").map((l) => { try { return JSON.parse(l); } catch { return null; } })
        .find((e) => e?.type === "error");
      expect(errorLine.code).toBe("stub_forced_error");
      expect(existsSync(join(workspace, "result.json"))).toBe(false);
      expect(existsSync(join(workspace, "artifacts"))).toBe(false);
    } finally {
      cleanupAll([workspace]);
    }
  });

  it("permission_denied behavior denies a communication tool call (canonical records)", () => {
    const workspace = tempDir("ws-perm-");
    try {
      const child = spawnSync(process.execPath, [STUB, "--session-dir", tempDir("s-perm-"),
        "--session-id", "r", "--workspace", workspace], {
        env: { ...process.env, STUB_BEHAVIOR: "permission_denied" },
        input: '{"type":"prompt","message":"publish"}\n',
        encoding: "utf8",
      });
      expect(child.status, child.stderr).toBe(0);
      const events = child.stdout.split("\n").filter(Boolean).map((line) => JSON.parse(line));
      const denied = events.find((e) => e.type === "permission_denied")!;
      expect(denied.toolCallId).toBe("call-1");
      expect(denied.toolName).toBe("mcp__communication__report_completion");
      const deniedEnd = events.find((e) => e.type === "tool_execution_end" && e.toolCallId === "call-1")!;
      expect(deniedEnd.isError).toBe(true);
      expect(deniedEnd.status).toBeUndefined();
      expect(existsSync(join(workspace, "result.json"))).toBe(false);
    } finally {
      cleanupAll([workspace]);
    }
  });

  it("never_start accepts the prompt and emits nothing (startup_timeout lever)", async () => {
    const child = spawn(process.execPath, [STUB, "--session-dir", tempDir("s-ns-"),
      "--session-id", "r", "--workspace", tempDir("ws-ns-")], {
      env: { ...process.env, STUB_BEHAVIOR: "never_start" },
      stdio: ["pipe", "pipe", "pipe"],
    });
    try {
      child.stdin!.write('{"type":"prompt","message":"work"}\n');
      let accepted = false;
      let sawAgentStart = false;
      const timer = setTimeout(() => child.kill("SIGKILL"), 1500);
      for await (const chunk of child.stdout!) {
        for (const line of String(chunk).split("\n").filter(Boolean)) {
          const record = JSON.parse(line);
          if (record.type === "response") accepted = true;
          if (record.type === "agent_start") sawAgentStart = true;
        }
        if (accepted) break;
      }
      clearTimeout(timer);
      expect(accepted).toBe(true);
      expect(sawAgentStart).toBe(false);
    } finally {
      child.kill("SIGKILL");
    }
  });

  it("abort settles an in-flight run with aborted=true; clear_queue/abort_bash respond", () => {
    const sessionDir = tempDir("session-abort-");
    const workspace = tempDir("ws-abort-");
    try {
      const child = spawnSync(process.execPath, [STUB, "--session-dir", sessionDir, "--session-id", "r"], {
        env: { ...process.env, STUB_BEHAVIOR: "hang", PI_WORKSPACE: workspace },
        input: [
          '{"id":"req-1","type":"clear_queue"}',
          '{"id":"req-2","type":"prompt","message":"long work"}',
          '{"id":"req-3","type":"abort_bash"}',
          '{"id":"req-4","type":"abort"}',
        ].join("\n") + "\n",
        encoding: "utf8",
      });
      expect(child.status, child.stderr).toBe(0);
      const records = child.stdout.split("\n").filter(Boolean).map((line) => JSON.parse(line));
      expect(records.filter((r) => r.type === "response").map((r) => r.id)).toEqual(["req-1", "req-2", "req-3", "req-4"]);
      const settled = records.filter((r) => r.type === "agent_settled");
      expect(settled).toHaveLength(1);
      expect(settled[0]!.aborted).toBe(true);
      const session = readText(join(sessionDir, "r.jsonl"));
      expect(session).toMatch(/"aborted":true/);
    } finally {
      cleanupAll([workspace, sessionDir]);
    }
  });

  it("rejects a non-boolean STUB_STAY_ALIVE spelling loudly", () => {
    const workspace = tempDir("ws-stay-");
    try {
      const child = spawnSync(process.execPath, [STUB, "--session-dir", tempDir("s-stay-"), "--session-id", "r"], {
        env: { ...process.env, STUB_BEHAVIOR: "succeed", PI_WORKSPACE: workspace, STUB_STAY_ALIVE: "1" },
        input: '{"type":"prompt","message":"x"}\n',
        encoding: "utf8",
      });
      expect(child.status).toBe(4);
      expect(child.stderr).toMatch(/STUB_STAY_ALIVE must be "true" or "false"/);
    } finally {
      cleanupAll([workspace]);
    }
  });

  it("requires PI_WORKSPACE when no --workspace argument is given", () => {
    const child = spawnSync(process.execPath, [STUB, "--session-dir", tempDir("s-req-"), "--session-id", "r"], {
      env: { ...process.env, PI_WORKSPACE: "" },
      input: "",
      encoding: "utf8",
    });
    expect(child.status).toBe(4);
    expect(child.stderr).toMatch(/PI_WORKSPACE is required/);
  });

  it("writes the session history to the pinned session file", () => {
    const sessionDir = tempDir("session-history-");
    const workspace = tempDir("ws-hist-");
    try {
      spawnSync(process.execPath, [STUB, "--session-dir", sessionDir, "--session-id", "hist-1"], {
        env: { ...process.env, STUB_BEHAVIOR: "succeed", PI_WORKSPACE: workspace },
        input: '{"type":"prompt","message":"x"}\n',
        encoding: "utf8",
      });
      const history = readFileSync(join(sessionDir, "hist-1.jsonl"), "utf8");
      expect(history).toMatch(/"type":"agent_start"/);
      expect(history).toMatch(/"type":"agent_settled"/);
    } finally {
      cleanupAll([workspace, sessionDir]);
    }
  });
});
