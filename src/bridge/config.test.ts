import { describe, expect, it } from "vitest";
import { parseBridgeConfig, terminalMarkerPath } from "./config.ts";
import { EnvError, clampSeconds } from "./env.ts";

const base: NodeJS.ProcessEnv = {
  PI_RUN_ID: "run-1",
  PI_SESSION_ID: "sess-run-1",
  PI_CALLBACK_BASE_URL: "http://127.0.0.1:8080/",
  PI_RUN_TOKEN: "token-1",
  PI_INPUT_FILE: "/run/input.json",
  PI_WORKSPACE: "/workspace",
  PI_SESSION_DIR: "/session",
  PI_LOGS_DIR: "/logs",
  PI_SPOOL_DIR: "/spool",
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

const defaults = { bin: "node", args: ["/opt/agent-runtime/stub/cli.js"] };

describe("parseBridgeConfig", () => {
  it("parses the full worker-injected Bridge group", () => {
    const config = parseBridgeConfig(base, defaults);
    expect(config.runId).toBe("run-1");
    expect(config.sessionId).toBe("sess-run-1");
    expect(config.baseUrl).toBe("http://127.0.0.1:8080");
    expect(config.runToken).toBe("token-1");
    expect(config.timings.httpDeliveryTimeoutMs).toBe(30_000);
    expect(config.timings.backoffs).toEqual([1, 2, 4, 8, 16, 30]);
    expect(config.timings.terminalRetrySeconds).toBe(30);
    expect(config.timings.emptySpoolPollMs).toBe(200);
    expect(config.timings.rpcCommandTimeoutMs).toBe(60_000);
    expect(config.timings.maxLogBytes).toBe(50 * 1024 * 1024);
    expect(config.timings.completionNudges).toBe(2);
    expect(config.timings.heartbeatSeconds).toBe(15);
    expect(config.timings.eventCadenceSeconds).toBe(5);
    expect(config.timings.mcpProbeTimeoutMs).toBe(5_000);
    expect(config.timings.stop).toEqual({
      settleWaitMs: 30_000, stdinGraceMs: 10_000, sigtermGraceMs: 5_000,
      childProcessPollIntervalMs: 250, childProcessWaitIntervalMs: 3_000,
    });
  });

  it("uses the default agent command when the env carries none", () => {
    const config = parseBridgeConfig(base, defaults);
    expect(config.agentBin).toBe("node");
    expect(config.agentArgs).toEqual(["/opt/agent-runtime/stub/cli.js"]);
  });

  it("splits PI_AGENT_ARGS on spaces and drops empties", () => {
    const config = parseBridgeConfig({ ...base, PI_AGENT_BIN: "pi", PI_AGENT_ARGS: "--mode rpc" }, defaults);
    expect(config.agentBin).toBe("pi");
    expect(config.agentArgs).toEqual(["--mode", "rpc"]);
  });

  it("clamps the optional image-env knobs", () => {
    const config = parseBridgeConfig({
      ...base,
      PI_COMPLETION_NUDGES: "5",
      PI_MCP_PROBE_TIMEOUT_SECONDS: "2",
      PI_HEARTBEAT_SECONDS: "60",
      PI_EVENT_CADENCE_SECONDS: "1",
    }, defaults);
    expect(config.timings.completionNudges).toBe(5);
    expect(config.timings.mcpProbeTimeoutMs).toBe(2_000);
    expect(config.timings.heartbeatSeconds).toBe(60);
    expect(config.timings.eventCadenceSeconds).toBe(1);
  });

  it("fails loudly naming the missing variable", () => {
    const { PI_RUN_ID: _omitted, ...incomplete } = base;
    expect(() => parseBridgeConfig(incomplete, defaults)).toThrow(EnvError);
    expect(() => parseBridgeConfig(incomplete, defaults)).toThrow(/PI_RUN_ID/);
  });

  it("rejects non-positive numbers", () => {
    expect(() => parseBridgeConfig({ ...base, BRIDGE_RPC_COMMAND_TIMEOUT_MS: "0" }, defaults)).toThrow(/BRIDGE_RPC_COMMAND_TIMEOUT_MS/);
    expect(() => parseBridgeConfig({ ...base, BRIDGE_RETRY_BACKOFF_SECONDS: "1,x,3" }, defaults)).toThrow(/BRIDGE_RETRY_BACKOFF_SECONDS/);
    expect(() => parseBridgeConfig({ ...base, PI_MAX_LOG_MB: "abc" }, defaults)).toThrow(/PI_MAX_LOG_MB/);
  });
});

describe("terminalMarkerPath", () => {
  it("is the .terminal-delivered file in the spool dir", () => {
    expect(terminalMarkerPath("/spool")).toBe("/spool/.terminal-delivered");
  });
});

describe("clampSeconds", () => {
  it("falls back on absent or invalid values", () => {
    expect(clampSeconds(undefined, 5)).toBe(5);
    expect(clampSeconds("abc", 5)).toBe(5);
    expect(clampSeconds("0", 5)).toBe(5);
    expect(clampSeconds("-1", 5)).toBe(5);
    expect(clampSeconds("3", 5)).toBe(3);
  });
});
