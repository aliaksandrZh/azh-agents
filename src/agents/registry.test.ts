import { describe, expect, it } from "vitest";
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { AGENTS, agentProfile, materializeAgentProfile, validateAgentProfile } from "./registry.ts";

describe("AGENTS registry", () => {
  it("ships the azh-worker and the stub profiles", () => {
    expect(Object.keys(AGENTS).sort()).toEqual(["azh-worker", "stub"]);
  });

  it("the azh-worker profile carries the worker-loop manifest", () => {
    const profile = AGENTS["azh-worker"]!;
    expect(profile.manifest.clone_mode).toBe("branch-continue");
    expect(profile.manifest.require_spec_approval).toBe(true);
    expect(profile.manifest.system_prompt).toBe("/opt/pi-agent/profile/APPEND_SYSTEM.md");
    expect(profile.manifest.tools).toContain("report_completion");
    expect(profile.manifest.forward_progress_events).toEqual([]);
    expect(profile.manifest.resources).toEqual({ cpu: 2.0, memory: "2GiB" });
  });

  it("the stub profile runs without credentials and without tools", () => {
    const profile = AGENTS["stub"]!;
    expect(profile.manifest.clone_mode).toBe("none");
    expect(profile.manifest.tools).toEqual([]);
    expect(profile.manifest.prompt).toBeNull();
  });

  it("every listed tool is declared in the communication catalog", () => {
    for (const profile of Object.values(AGENTS))
      expect(validateAgentProfile(profile)).toEqual([]);
  });

  it("flags unknown tools and manifest-name mismatches", () => {
    const problems = validateAgentProfile({
      name: "x",
      manifest: { name: "y", clone_mode: "none", tools: ["bash"], forward_progress_events: [], resources: { cpu: 1, memory: "1MiB" } },
      assetFiles: [],
    });
    expect(problems).toHaveLength(2);
  });

  it("agentProfile throws for an unknown profile name", () => {
    expect(() => agentProfile("nonexistent")).toThrow(/unknown agent profile/);
  });
});

describe("materializeAgentProfile", () => {
  it("materializes the azh-worker profile: agent.json, prompt, settings, skills, mcp.json", () => {
    const target = mkdtempSync(join(tmpdir(), "materialize-"));
    try {
      materializeAgentProfile("azh-worker", target, {
        mcpBundlePath: "/opt/agent-runtime/dist/mcp/cli.js",
      });
      const agentJson = JSON.parse(readFileSync(join(target, "agent.json"), "utf8"));
      expect(agentJson.name).toBe("azh-worker");
      expect(agentJson.clone_mode).toBe("branch-continue");
      expect(existsSync(join(target, "APPEND_SYSTEM.md"))).toBe(true);
      expect(existsSync(join(target, "settings.json"))).toBe(true);
      expect(existsSync(join(target, "models.json"))).toBe(true);
      const skills = readdirSync(join(target, "skills")).sort();
      expect(skills.length).toBeGreaterThan(5);
      expect(existsSync(join(target, "skills", "tdd", "SKILL.md"))).toBe(true);
      const mcpJson = JSON.parse(readFileSync(join(target, "mcp.json"), "utf8"));
      expect(mcpJson.mcpServers.communication.args).toEqual([
        "/opt/agent-runtime/dist/mcp/cli.js",
        join(target, "agent.json"),
      ]);
    } finally {
      rmSync(target, { recursive: true, force: true });
    }
  });

  it("materializes the stub profile without assets", () => {
    const target = mkdtempSync(join(tmpdir(), "materialize-stub-"));
    try {
      materializeAgentProfile("stub", target);
      const agentJson = JSON.parse(readFileSync(join(target, "agent.json"), "utf8"));
      expect(agentJson.name).toBe("stub");
      expect(existsSync(join(target, "APPEND_SYSTEM.md"))).toBe(false);
      expect(existsSync(join(target, "mcp.json"))).toBe(true);
    } finally {
      rmSync(target, { recursive: true, force: true });
    }
  });

  it("replaces a previous materialization instead of merging stale files", () => {
    const target = mkdtempSync(join(tmpdir(), "materialize-re-"));
    try {
      materializeAgentProfile("stub", target);
      writeFileSync(join(target, "stale.txt"), "leftover");
      materializeAgentProfile("stub", target);
      expect(existsSync(join(target, "stale.txt"))).toBe(false);
      expect(existsSync(join(target, "agent.json"))).toBe(true);
    } finally {
      rmSync(target, { recursive: true, force: true });
    }
  });

  it("rejects an unknown profile", () => {
    expect(() => materializeAgentProfile("nonexistent", mkdtempSync(join(tmpdir(), "x-")))).toThrow(/unknown agent profile/);
  });
});
