import { describe, expect, it } from "vitest";
import { existsSync, mkdtempSync, rmSync, statSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { LogTrio, openLogs } from "./logs.ts";

function tempDir(prefix: string): string {
  return mkdtempSync(join(tmpdir(), prefix));
}

describe("LogTrio", () => {
  it("rotates under the shared budget, oldest segments first", () => {
    const logsDir = tempDir("logs-");
    const trio = new LogTrio(logsDir, 2048);
    trio.write("stdout.log", "x".repeat(700));
    trio.write("stdout.log", "x".repeat(700));
    expect(existsSync(join(logsDir, "stdout.log.1"))).toBe(true);
    trio.write("stderr.log", "y".repeat(700));
    expect(existsSync(join(logsDir, "stdout.log.1"))).toBe(false);
    expect(trio.usedBytes()).toBeLessThanOrEqual(2048 + 1024);
    rmSync(logsDir, { recursive: true, force: true });
  });

  it("keeps the boot line in bridge.log via openLogs", () => {
    const logsDir = tempDir("logs-boot-");
    const logs = openLogs(logsDir, 1024 * 1024, "boot line\n");
    expect(logs.write).toBeTypeOf("function");
    expect(statSync(join(logsDir, "bridge.log")).size).toBeGreaterThan(0);
    rmSync(logsDir, { recursive: true, force: true });
  });

  it("rejects files outside the trio", () => {
    const logsDir = tempDir("logs-bad-");
    const trio = new LogTrio(logsDir, 1024 * 1024);
    expect(() => trio.write("session.jsonl", "x")).toThrow(/not part of the log trio/);
    rmSync(logsDir, { recursive: true, force: true });
  });
});
