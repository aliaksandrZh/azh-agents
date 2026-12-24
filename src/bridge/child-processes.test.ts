import { describe, expect, it } from "vitest";
import { existsSync } from "node:fs";
import { spawn } from "node:child_process";
import { listChildPids } from "./child-processes.ts";

describe("listChildPids", () => {
  it("detects children via /proc, degrades to empty without it", async () => {
    const hasProc = existsSync("/proc");
    const child = spawn(process.execPath, ["-e", "setInterval(() => {}, 1000);"], { stdio: "ignore" });
    try {
      await new Promise((resolve) => setTimeout(resolve, 300));
      const children = listChildPids(process.pid);
      if (hasProc) expect(children).toContain(child.pid);
      else expect(children).toEqual([]);
    } finally {
      child.kill("SIGKILL");
      await exited(child);
    }
    expect(listChildPids(-1)).toEqual([]);
  });
});

async function exited(child: { exitCode: number | null; once(event: string, listener: () => void): unknown }): Promise<void> {
  if (child.exitCode !== null) return;
  await new Promise<void>((resolve) => child.once("exit", () => resolve()));
}
