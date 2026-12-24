#!/usr/bin/env node
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { createAgentSpawner } from "./agent-process.ts";
import { parseBridgeConfig, terminalMarkerPath } from "./config.ts";
import { EnvError } from "./env.ts";
import { createCallbackPoster } from "./http-callbacks.ts";
import { openLogs } from "./logs.ts";
import { openSpool } from "./spool.ts";
import { runBridge } from "./run-bridge.ts";
import { resolveRoutePolicy, type AgentManifest } from "./route-policy.ts";
import { readToolCatalogFile } from "../tools/catalog-file.ts";
import type { ToolCatalog } from "../tools/catalog.ts";
import { listChildPids } from "./child-processes.ts";
import { execGit, gitFacts } from "./git-commands.ts";

const defaultAgentArgs = [fileURLToPath(new URL("../stub/cli.js", import.meta.url))];

function run(): void {
  let config;
  try {
    config = parseBridgeConfig(process.env, { bin: "node", args: defaultAgentArgs });
  } catch (error) {
    if (error instanceof EnvError) {
      process.stderr.write(`${error.message}\n`);
      process.exit(4);
    }
    throw error;
  }

  const bootLine = `bridge ${config.runId} boot (agent: ${config.agentBin} ${config.agentArgs.join(" ")})\n`;
  const logs = openLogs(config.logsDir, config.timings.maxLogBytes, bootLine);
  process.stdout.write(bootLine);
  const log = (line: string): void => {
    process.stdout.write(line);
    logs.write("bridge.log", line);
  };
  const echo = (line: string): void => {
    process.stdout.write(line);
  };

  const marker = terminalMarkerPath(config.spoolDir);
  const spool = openSpool(config.spoolDir, {
    onTerminalDelivered: () => writeFileSync(marker, `${new Date().toISOString()}\n`),
  });

  const manifest = readManifest();
  config.routePolicy = resolveRoutePolicy(
    manifest,
    (path) => readFileSync(path, "utf8"),
    process.stderr.write.bind(process.stderr),
    readMergedCatalog(),
  );
  log(`route-events forward allow-list: ${[...config.routePolicy.forwardEvents].join(", ") || "none"}\n`);

  const stopRequested = new Promise<string>((resolve) => {
    process.once("SIGTERM", () => resolve("container stopped"));
  });

  void runBridge(config, {
    spool,
    logs,
    log,
    echo,
    post: createCallbackPoster({
      baseUrl: config.baseUrl,
      runToken: config.runToken,
      timeoutMs: config.timings.httpDeliveryTimeoutMs,
      log,
    }),
    spawnAgent: createAgentSpawner(config.agentBin, { cwd: config.workspace, env: process.env }),
    terminalDelivered: () => existsSync(marker),
    readInput: () => JSON.parse(readFileSync(config.inputFile, "utf8")),
    gitFacts: (workspace) => gitFacts(workspace, execGit),
    childPids: listChildPids,
  }, stopRequested).then((code) => process.exit(code));
}

function readManifest(): AgentManifest | null {
  try {
    const profileDir = process.env.PI_CODING_AGENT_DIR || "/opt/pi-agent/profile";
    return JSON.parse(readFileSync(join(profileDir, "agent.json"), "utf8")) as AgentManifest;
  } catch {
    return null;
  }
}

/** The profile's merged tool catalog, or undefined when absent (compiled default applies). */
function readMergedCatalog(): ToolCatalog | undefined {
  try {
    const profileDir = process.env.PI_CODING_AGENT_DIR || "/opt/pi-agent/profile";
    return readToolCatalogFile(join(profileDir, "tools-catalog.json"), "tools-catalog.json");
  } catch {
    return undefined;
  }
}

run();
