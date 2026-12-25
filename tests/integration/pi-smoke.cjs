const { existsSync, mkdirSync } = require("node:fs");
const { spawn } = require("node:child_process");

const fail = (message) => {
  console.error(`FAIL: ${message}`);
  process.exit(1);
};
const assert = (ok, message) => {
  if (!ok) fail(message);
};

const agentDir = "/root/.pi/agent";
assert(existsSync(`${agentDir}/agent.json`), `profile agent.json missing at ${agentDir}`);
assert(existsSync(`${agentDir}/settings.json`), `profile settings.json missing at ${agentDir}`);
assert(existsSync(`${agentDir}/skills`), `profile skills missing at ${agentDir}`);

const config = require("/usr/local/lib/node_modules/@earendil-works/pi-coding-agent/dist/config.js");
assert(config.getAgentDir() === agentDir, `pi resolves agent dir to ${config.getAgentDir()}, expected ${agentDir}`);

for (const dir of ["/tmp/pi-smoke-ws", "/tmp/pi-smoke-sessions", "/tmp/pi-smoke-logs", "/tmp/pi-smoke-spool"]) {
  mkdirSync(dir, { recursive: true });
}

const agent = spawn(
  "pi",
  ["--mode", "rpc", "--session-dir", "/tmp/pi-smoke-sessions", "--session-id", "smoke"],
  {
    env: {
      ...process.env,
      PI_WORKSPACE: "/tmp/pi-smoke-ws",
      PI_SESSION_DIR: "/tmp/pi-smoke-sessions",
      PI_LOGS_DIR: "/tmp/pi-smoke-logs",
      PI_SPOOL_DIR: "/tmp/pi-smoke-spool",
    },
    stdio: ["pipe", "pipe", "pipe"],
  },
);

let lineBuffer = "";
let done = false;
const timeout = setTimeout(() => {
  fail(`no rpc response within 60s; last stdout: ${lineBuffer.slice(-2000)}`);
}, 60_000);

agent.stdout.on("data", (chunk) => {
  if (done) return;
  lineBuffer += chunk.toString();
  const lines = lineBuffer.split("\n");
  lineBuffer = lines.pop() ?? "";
  for (const line of lines) {
    if (!line.trim()) continue;
    let record;
    try {
      record = JSON.parse(line);
    } catch {
      continue;
    }
    if (record.id !== "smoke-1") continue;
    done = true;
    clearTimeout(timeout);
    assert(record.type === "response", `rpc response expected, got type ${String(record.type)}`);
    assert(
      typeof record.data?.sessionFile !== "string" || record.data.sessionFile.endsWith(".jsonl"),
      `unexpected sessionFile: ${JSON.stringify(record.data?.sessionFile)}`,
    );
    console.log(`OK: pi answered the rpc handshake (agent dir ${agentDir})`);
    agent.kill();
    process.exit(0);
  }
});

agent.stderr.on("data", (chunk) => {
  console.error(`pi stderr: ${chunk.toString().slice(0, 2000)}`);
});

agent.on("exit", (code) => {
  if (!done) fail(`pi exited before the rpc handshake (code ${code})`);
});

agent.stdin.write(`${JSON.stringify({ id: "smoke-1", type: "get_state" })}\n`);
