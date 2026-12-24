import { describe, expect, it } from "vitest";
import { readFileSync, readdirSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const srcRoot = join(dirname(fileURLToPath(new URL(import.meta.url))), "..", "src");

const domainModules = new Set([
  "bridge/event-mapper.ts",
  "bridge/rpc-correlator.ts",
  "bridge/prompt.ts",
  "bridge/terminals.ts",
  "bridge/route-policy.ts",
]);

// env/config are the composition-root's env plane: they parse the container-injected
// environment and are consumed by the CLI, never by the orchestration core.
const infrastructureModules = new Set([
  "bridge/env.ts",
  "bridge/config.ts",
  "bridge/spool.ts",
  "bridge/logs.ts",
  "bridge/git-commands.ts",
  "bridge/child-processes.ts",
  "bridge/http-callbacks.ts",
  "bridge/agent-process.ts",
]);

const applicationModules = new Set([
  "bridge/ports.ts",
  "bridge/run-bridge.ts",
  "bridge/stop.ts",
]);

function importsOf(file: string): string[] {
  const text = readFileSync(join(srcRoot, file), "utf8");
  return [...text.matchAll(/from\s+"([^"]+)"/g)].map((match) => match[1]!);
}

const resolveLocal = (file: string, specifier: string): string | null => {
  if (!specifier.startsWith(".")) return null;
  return join(dirname(file), specifier).replace(srcRoot + "/", "");
};

describe("architecture: the bridge's dependency direction", () => {
  it("domain modules import nothing from infrastructure or application", () => {
    for (const file of domainModules) {
      for (const specifier of importsOf(file)) {
        const target = resolveLocal(file, specifier);
        if (target === null) continue;
        expect(infrastructureModules.has(target), `${file} must not import infrastructure ${target}`).toBe(false);
        expect(applicationModules.has(target), `${file} must not import application ${target}`).toBe(false);
      }
    }
  });

  it("application modules import nothing from infrastructure", () => {
    for (const file of applicationModules) {
      for (const specifier of importsOf(file)) {
        const target = resolveLocal(file, specifier);
        if (target === null) continue;
        expect(infrastructureModules.has(target), `${file} must not import infrastructure ${target}`).toBe(false);
      }
    }
  });

  it("application and domain modules do no direct I/O (no node:fs, node:child_process, node:net)", () => {
    for (const file of [...domainModules, ...applicationModules]) {
      for (const specifier of importsOf(file)) {
        expect(
          ["node:fs", "node:child_process", "node:http", "node:net"].includes(specifier),
          `${file} must not import ${specifier} directly`,
        ).toBe(false);
      }
    }
  });
});
