import { describe, expect, it } from "vitest";
import { spawn } from "node:child_process";
import { buildGracefulStopSequence } from "./stop.ts";
import type { AgentProcess, StopBudgets } from "./ports.ts";

const budgets: StopBudgets = {
  settleWaitMs: 200,
  stdinGraceMs: 100,
  sigtermGraceMs: 100,
  childProcessPollIntervalMs: 20,
  childProcessWaitIntervalMs: 100,
};

function fakeAgent(exitAfter: Promise<number>): AgentProcess {
  return {
    pid: 123456,
    writeStdin: () => {},
    endStdin: () => {},
    kill: () => {},
    onStdoutLine: () => {},
    onStderr: () => {},
    onError: () => {},
    exit: exitAfter,
  };
}

describe("buildGracefulStopSequence", () => {
  it("runs clear_queue, abort, abort_bash in order and verifies the tree", async () => {
    const commands: string[] = [];
    const lines: string[] = [];
    const stop = buildGracefulStopSequence({
      agent: fakeAgent(Promise.resolve(0)),
      sendCommand: async (type) => { commands.push(type); },
      isSettled: () => true,
      waitForExit: async () => true,
      log: (line) => lines.push(line),
      childPids: () => [],
      ...budgets,
    });
    await stop();
    expect(commands).toEqual(["clear_queue", "abort", "abort_bash"]);
    expect(lines.some((line) => line.includes("stop sequence complete"))).toBe(true);
  });

  it("tolerates rpc commands that do not resolve", async () => {
    const lines: string[] = [];
    const stop = buildGracefulStopSequence({
      agent: fakeAgent(Promise.resolve(0)),
      sendCommand: async () => { throw new Error("no channel"); },
      isSettled: () => true,
      waitForExit: async () => true,
      log: (line) => lines.push(line),
      childPids: () => [],
      ...budgets,
    });
    await stop();
    expect(lines.filter((line) => line.includes("did not resolve"))).toHaveLength(3);
  });

  it("requires positive stop budgets", () => {
    expect(() => buildGracefulStopSequence({
      agent: fakeAgent(Promise.resolve(0)),
      sendCommand: async () => {},
      isSettled: () => true,
      waitForExit: async () => true,
      log: () => {},
      childPids: () => [],
      ...budgets,
      settleWaitMs: 0,
    })).toThrow(/required positive numbers/);
  });

  it("SIGKILLs a surviving child of the snapshotted tree", async () => {
    const child = spawn(process.execPath, ["-e", "setInterval(() => {}, 1000);"], { stdio: "ignore" });
    await new Promise((resolve) => setTimeout(resolve, 200));
    try {
      const stop = buildGracefulStopSequence({
        agent: fakeAgent(Promise.resolve(0)),
        sendCommand: async () => {},
        isSettled: () => true,
        waitForExit: async () => true,
        log: () => {},
        childPids: (ppid) => (ppid === 123456 ? [child.pid!] : []),
        ...budgets,
      });
      await stop();
      const alive = await new Promise<boolean>((resolve) => {
        try { process.kill(child.pid!, 0); resolve(true); } catch { resolve(false); }
      });
      expect(alive).toBe(false);
    } finally {
      child.kill("SIGKILL");
      await exited(child);
    }
  });
});

async function exited(child: { exitCode: number | null; once(event: string, listener: () => void): unknown }): Promise<void> {
  if (child.exitCode !== null) return;
  await Promise.race([
    new Promise<void>((resolve) => child.once("exit", () => resolve())),
    new Promise<void>((resolve) => setTimeout(resolve, 1_000)),
  ]);
}
