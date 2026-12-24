#!/usr/bin/env node
import { runStubAgent, type StubBehavior, type StubOptions } from "./stub-agent.ts";

interface Argv {
  [key: string]: string | undefined;
}

function parseArgs(argv: string[]): Argv {
  const parsed: Argv = {};
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]!;
    if (arg.startsWith("--")) parsed[arg.slice(2)] = argv[i + 1];
  }
  return parsed;
}

const BEHAVIORS: ReadonlySet<string> = new Set([
  "succeed", "no_completion", "escalate", "bad_payload", "fail", "hang",
  "never_start", "permission_denied", "mcp_failed", "worker_loop",
]);

function resolveStayAlive(value: string | undefined): boolean {
  if (value === undefined || value === "false") return false;
  if (value === "true") return true;
  process.stderr.write(`pi-stub: STUB_STAY_ALIVE must be "true" or "false" (got: ${value})\n`);
  process.exit(4);
}

function main(): void {
  const args = parseArgs(process.argv.slice(2));
  const sessionDir = args["session-dir"] ?? "/session";
  const sessionId = args["session-id"] ?? "stub";
  const workspace = args["workspace"] ?? process.env.PI_WORKSPACE;
  if (!workspace) {
    process.stderr.write("pi-stub: PI_WORKSPACE is required\n");
    process.exit(4);
  }

  const behaviorEnv = process.env.STUB_BEHAVIOR;
  const behaviorFlag = process.argv.indexOf("--behavior") > -1
    ? process.argv[process.argv.indexOf("--behavior") + 1]
    : null;
  const behavior = (behaviorEnv || behaviorFlag || "succeed") as StubBehavior;

  const options: StubOptions = {
    sessionDir,
    sessionId,
    workspace,
    behavior,
    stayAlive: resolveStayAlive(process.env.STUB_STAY_ALIVE),
    specApproval: (process.env.STUB_SPEC_APPROVAL || "false").toLowerCase() === "true",
    out: (line) => process.stdout.write(line),
    err: (line) => process.stderr.write(line),
    env: process.env,
  };

  if (!BEHAVIORS.has(behavior)) {
    process.stderr.write(`pi-stub: unknown STUB_BEHAVIOR '${behavior}'\n`);
    process.exit(4);
  }

  runStubAgent(options);
}

main();
