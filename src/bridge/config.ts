import { join } from "node:path";
import { clampSeconds, requiredEnv, requiredInt, requiredIntList } from "./env.ts";
import type { BridgeRunConfig, RoutePolicy } from "./ports.ts";

export interface AgentCommand {
  bin: string;
  args: string[];
}

export function parseBridgeConfig(env: NodeJS.ProcessEnv, defaultAgentCommand: AgentCommand): BridgeRunConfig {
  return {
    runId: requiredEnv(env, "PI_RUN_ID"),
    sessionId: requiredEnv(env, "PI_SESSION_ID"),
    baseUrl: requiredEnv(env, "PI_CALLBACK_BASE_URL").replace(/\/$/, ""),
    runToken: requiredEnv(env, "PI_RUN_TOKEN"),
    inputFile: requiredEnv(env, "PI_INPUT_FILE"),
    workspace: requiredEnv(env, "PI_WORKSPACE"),
    sessionDir: requiredEnv(env, "PI_SESSION_DIR"),
    logsDir: requiredEnv(env, "PI_LOGS_DIR"),
    spoolDir: requiredEnv(env, "PI_SPOOL_DIR"),
    agentBin: env.PI_AGENT_BIN || defaultAgentCommand.bin,
    agentArgs: (env.PI_AGENT_ARGS ? env.PI_AGENT_ARGS.split(" ").filter(Boolean) : defaultAgentCommand.args),
    timings: {
      httpDeliveryTimeoutMs: requiredInt(env, "BRIDGE_HTTP_DELIVERY_TIMEOUT_SECONDS") * 1000,
      backoffs: requiredIntList(env, "BRIDGE_RETRY_BACKOFF_SECONDS"),
      terminalRetrySeconds: requiredInt(env, "BRIDGE_TERMINAL_RETRY_INTERVAL_SECONDS"),
      emptySpoolPollMs: requiredInt(env, "BRIDGE_EMPTY_SPOOL_POLL_INTERVAL_MS"),
      rpcCommandTimeoutMs: requiredInt(env, "BRIDGE_RPC_COMMAND_TIMEOUT_MS"),
      maxLogBytes: requiredInt(env, "PI_MAX_LOG_MB") * 1024 * 1024,
      mcpProbeTimeoutMs: clampSeconds(env.PI_MCP_PROBE_TIMEOUT_SECONDS, 5) * 1000,
      heartbeatSeconds: clampSeconds(env.PI_HEARTBEAT_SECONDS, 15),
      eventCadenceSeconds: clampSeconds(env.PI_EVENT_CADENCE_SECONDS, 5),
      completionNudges: parseNudges(env.PI_COMPLETION_NUDGES),
      stop: {
        settleWaitMs: requiredInt(env, "BRIDGE_STOP_SETTLE_WAIT_MS"),
        stdinGraceMs: requiredInt(env, "BRIDGE_STDIN_GRACE_MS"),
        sigtermGraceMs: requiredInt(env, "BRIDGE_SIGTERM_GRACE_MS"),
        childProcessPollIntervalMs: requiredInt(env, "BRIDGE_CHILD_PROCESS_POLL_INTERVAL_MS"),
        childProcessWaitIntervalMs: requiredInt(env, "BRIDGE_CHILD_PROCESS_WAIT_INTERVAL_MS"),
      },
    },
    routePolicy: { forwardEvents: new Set(), routeTools: new Set(), initialPrompt: "" } satisfies RoutePolicy,
  };
}

function parseNudges(value: string | undefined): number {
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed >= 0 ? Math.floor(parsed) : 2;
}

export function terminalMarkerPath(spoolDir: string): string {
  return join(spoolDir, ".terminal-delivered");
}
