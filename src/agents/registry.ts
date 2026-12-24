import { cpSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { VOCABULARY } from "../mcp/schemas.ts";
import { generateMcpJson } from "../mcp/mcpjson.ts";
import { azhWorkerProfile } from "./azh-worker/manifest.ts";
import { stubProfile } from "./stub/manifest.ts";
import type { AgentProfile } from "./profile.ts";

export type { AgentProfile, AgentProfileManifest } from "./profile.ts";

export const AGENTS: Readonly<Record<string, AgentProfile>> = Object.freeze(Object.fromEntries(
  [azhWorkerProfile, stubProfile].map((profile) => [profile.name, profile]),
));

export function agentProfile(name: string): AgentProfile {
  const profile = AGENTS[name];
  if (!profile) {
    const known = Object.keys(AGENTS).join(", ");
    throw new Error(`unknown agent profile '${name}' — known profiles: ${known}`);
  }
  return profile;
}

function profileAssetsDir(name: string): string {
  return fileURLToPath(new URL(`./${name}/`, import.meta.url));
}

export interface MaterializeOptions {
  mcpBundlePath?: string;
  manifestArgPath?: string;
}

/**
 * Materializes one agent profile into a target directory: the profile manifest as
 * agent.json, the boot prompt, the settings and the skills tree, plus the generated
 * mcp.json. The caller passes the profile name; adding a future agent is a new data
 * directory plus one registry entry.
 */
export function materializeAgentProfile(
  name: string,
  targetDir: string,
  options: MaterializeOptions = {},
): void {
  const profile = agentProfile(name);
  validateProfileOrThrow(profile);

  rmSync(targetDir, { recursive: true, force: true });
  mkdirSync(targetDir, { recursive: true });

  const assetsDir = profileAssetsDir(name);
  for (const asset of profile.assetFiles) {
    cpSync(join(assetsDir, asset.source), join(targetDir, asset.target), { recursive: true });
  }

  writeFileSync(join(targetDir, "agent.json"), JSON.stringify(profile.manifest, null, 2) + "\n");
  const mcpJson = generateMcpJson(profile.manifest, {
    bundle: options.mcpBundlePath ?? "/opt/agent-runtime/dist/mcp/cli.js",
    manifestArg: options.manifestArgPath ?? join(targetDir, "agent.json"),
  });
  writeFileSync(join(targetDir, "mcp.json"), JSON.stringify(mcpJson, null, 2) + "\n");
}

function validateProfileOrThrow(profile: AgentProfile): void {
  const problems = validateAgentProfile(profile);
  if (problems.length > 0)
    throw new Error(`agent profile '${profile.name}' is invalid — ${problems.join("; ")}`);
}

export function validateAgentProfile(profile: AgentProfile): string[] {
  const problems: string[] = [];
  if (profile.manifest.name !== profile.name)
    problems.push(`manifest name '${profile.manifest.name}' does not match the profile name '${profile.name}'`);
  for (const tool of profile.manifest.tools) {
    if (!VOCABULARY.has(tool))
      problems.push(`tool '${tool}' is not declared in the communication tool catalog`);
  }
  return problems;
}
