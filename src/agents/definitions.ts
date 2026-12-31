import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { read, validate } from "@aliaksandrzh/azh-ts-toolkit";
import { TOOLS_CATALOG, type ToolCatalog } from "../tools/catalog.ts";
import { mergeToolCatalogs, readToolCatalogFile } from "../tools/catalog-file.ts";
import { generateMcpJson, mergeMcpJson } from "../mcp/mcpjson.ts";
import { CLONE_MODES, type AgentProfile, type AgentProfileManifest, type CredentialBinding } from "./profile.ts";

export type { AgentProfile, AgentProfileManifest, CredentialBinding } from "./profile.ts";

export interface MaterializeOptions {
  /** Directory holding the consumer's agent definitions — one subdirectory per agent. */
  definitionsDir: string;
  mcpBundlePath?: string;
  manifestArgPath?: string;
}

const MANIFEST_ASSETS: readonly string[] = [
  "agent.json",
  "tool-catalog.json",
  "credentials.json",
  "mcp.json",
];
const BUILD_ASSETS: readonly string[] = ["Dockerfile"];

/**
 * Loads and validates one agent definition. There are no built-in agents: everything
 * comes from the definitions directory, one subdirectory per agent, holding
 *
 *   agent.json          — the profile manifest (required)
 *   tool-catalog.json   — extension of the compiled default tool catalog (optional)
 *   credentials.json    — credential bindings, pointers only (optional)
 *   mcp.json            — extra MCP server entries, merged over the generated
 *                         communication-only file (optional)
 *   everything else     — assets copied verbatim into the materialized profile
 *
 * Validation is toolkit-only and collects every problem; an invalid definition never
 * reaches materialization or a build.
 */
export function loadDefinition(name: string, definitionsDir: string): AgentProfile {
  const dir = join(definitionsDir, name);
  if (!existsSync(dir)) {
    throw new Error(`agent definition '${name}' not found under ${definitionsDir}`);
  }

  const manifest = loadManifest(dir, name);
  const extension = loadExtension(dir, name);
  const credentials = loadCredentialBindings(dir, name);
  const mcpServers = loadMcpServers(dir, name);
  const dockerfile = existsSync(join(dir, "Dockerfile"))
    ? { problems: [] }
    : { problems: [`Dockerfile is missing under ${dir}`] };
  const problems = [manifest.problems, extension.problems, credentials.problems, mcpServers.problems, dockerfile.problems].flat();
  if (problems.length > 0) {
    throw new Error(`agent definition '${name}' is invalid — ${problems.join("; ")}`);
  }

  const merged = mergeToolCatalogs(TOOLS_CATALOG, extension.value ?? { tools: {} });
  if (merged.problems.length > 0) {
    throw new Error(`agent definition '${name}' is invalid — ${merged.problems.join("; ")}`);
  }
  const undeclared = manifest.value.tools.filter((tool) => !merged.catalog.tools[tool]);
  if (undeclared.length > 0) {
    throw new Error(
      `agent definition '${name}': tools not declared in the (default + extension) tool catalog: ${undeclared.join(", ")}`,
    );
  }

  return {
    name,
    manifest: manifest.value,
    toolCatalog: merged.catalog,
    credentials: credentials.value,
    extraMcpServers: mcpServers.value,
    assetNames: readdirSync(dir).filter((entry) => !MANIFEST_ASSETS.includes(entry) && !BUILD_ASSETS.includes(entry)),
    sourceDir: dir,
  };
}

/**
 * Materializes one agent definition into a target directory: the profile manifest as
 * agent.json, the merged tool catalog as tools-catalog.json, the credential bindings
 * as credentials.json (when any), the definition's assets verbatim, and the generated
 * communication-only mcp.json merged with the definition's extra server entries. The
 * caller owns the target; image-internal layouts are not part of any public contract.
 */
export function materializeAgentProfile(
  name: string,
  targetDir: string,
  options: MaterializeOptions,
): void {
  materializeProfile(loadDefinition(name, options.definitionsDir), targetDir, options);
}

/** Low-level materialization of an already-loaded profile — for callers that hold
 * an already-loaded definition and reuse it across targets. */
export function materializeProfile(
  profile: AgentProfile,
  targetDir: string,
  options: Pick<MaterializeOptions, "mcpBundlePath" | "manifestArgPath"> = {},
): void {
  rmSync(targetDir, { recursive: true, force: true });
  mkdirSync(targetDir, { recursive: true });

  for (const asset of profile.assetNames) {
    cpSync(join(profile.sourceDir, asset), join(targetDir, asset), { recursive: true });
  }

  writeFileSync(join(targetDir, "agent.json"), JSON.stringify(profile.manifest, null, 2) + "\n");
  writeFileSync(join(targetDir, "tools-catalog.json"), JSON.stringify(profile.toolCatalog, null, 2) + "\n");
  if (profile.credentials.length > 0) {
    writeFileSync(
      join(targetDir, "credentials.json"),
      JSON.stringify({ bindings: profile.credentials }, null, 2) + "\n",
    );
  }
  const mcpJson = mergeMcpJson(
    generateMcpJson(profile.manifest, {
      bundle: options.mcpBundlePath ?? "/opt/agent-runtime/dist/mcp/cli.js",
      ...(options.manifestArgPath !== undefined ? { manifestArg: options.manifestArgPath } : {}),
    }),
    profile.extraMcpServers,
  );
  writeFileSync(join(targetDir, "mcp.json"), JSON.stringify(mcpJson, null, 2) + "\n");
}


interface LoadResult<T> {
  value: T;
  problems: string[];
}

function loadManifest(dir: string, name: string): LoadResult<AgentProfileManifest> {
  const path = join(dir, "agent.json");
  if (!existsSync(path)) {
    return { value: emptyManifest(name), problems: [`agent.json is missing under ${dir}`] };
  }
  let raw: unknown;
  try {
    raw = JSON.parse(readFileSync(path, "utf8"));
  } catch (error) {
    return { value: emptyManifest(name), problems: [`agent.json is unreadable or not JSON — ${(error as Error).message}`] };
  }
  return validateManifest(raw, name);
}

function validateManifest(raw: unknown, agentName: string): LoadResult<AgentProfileManifest> {
  if (raw === null || typeof raw !== "object" || Array.isArray(raw)) {
    return { value: emptyManifest(agentName), problems: ["agent.json must be a JSON object"] };
  }
  const m = raw as Record<string, unknown>;
  const problems: string[] = [];

  let manifestName: string;
  try {
    manifestName = read(m, "name").required().nonEmpty().asString();
  } catch (error) {
    return { value: emptyManifest(agentName), problems: [(error as Error).message] };
  }
  if (manifestName !== agentName) {
    problems.push(`agent.json: 'name' '${manifestName}' does not match the definition directory '${agentName}'`);
  }

  let cloneMode: AgentProfileManifest["clone_mode"];
  try {
    cloneMode = validate(m.clone_mode as string, "agent.json: 'clone_mode'").asEnum(CLONE_MODES);
  } catch (error) {
    cloneMode = "plain";
    problems.push((error as Error).message);
  }

  if (!Array.isArray(m.tools) || m.tools.some((tool) => typeof tool !== "string")) {
    problems.push("agent.json: 'tools' must be an array of tool names");
  }
  problems.push(...validateResources(m.resources));
  if (m.prompt !== undefined && m.prompt !== null && typeof m.prompt !== "string") {
    problems.push("agent.json: 'prompt' must be a string or null");
  }
  if (m.require_spec_approval !== undefined && typeof m.require_spec_approval !== "boolean") {
    problems.push("agent.json: 'require_spec_approval' must be a boolean");
  }
  if (m.system_prompt !== undefined && typeof m.system_prompt !== "string") {
    problems.push("agent.json: 'system_prompt' must be a string");
  }
  if (
    m.forward_progress_events !== undefined &&
    (!Array.isArray(m.forward_progress_events) || m.forward_progress_events.some((event) => typeof event !== "string"))
  ) {
    problems.push("agent.json: 'forward_progress_events' must be an array of strings");
  }

  const value: AgentProfileManifest = {
    name: manifestName,
    clone_mode: cloneMode,
    tools: Array.isArray(m.tools) ? (m.tools as string[]) : [],
    prompt: m.prompt as AgentProfileManifest["prompt"],
    forward_progress_events: Array.isArray(m.forward_progress_events)
      ? (m.forward_progress_events as string[])
      : [],
    resources: m.resources as AgentProfileManifest["resources"],
    ...(m.require_spec_approval !== undefined
      ? { require_spec_approval: m.require_spec_approval as boolean }
      : {}),
    ...(m.system_prompt !== undefined ? { system_prompt: m.system_prompt as string } : {}),
  };
  return { value, problems };
}

function validateResources(resources: unknown): string[] {
  if (resources === null || typeof resources !== "object" || Array.isArray(resources)) {
    return ["agent.json: 'resources' must be an object"];
  }
  const r = resources as Record<string, unknown>;
  const problems: string[] = [];
  try {
    read(r, "cpu").required().asNumber().positive();
  } catch (error) {
    problems.push(`agent.json: 'resources.${(error as Error).message}'`);
  }
  try {
    const memory = read(r, "memory").required().nonEmpty().asString();
    if (!/^\d+[KMGT]iB$/.test(memory)) {
      problems.push("agent.json: 'resources.memory' must look like '2GiB'");
    }
  } catch (error) {
    problems.push(`agent.json: 'resources.${(error as Error).message}'`);
  }
  return problems;
}

function emptyManifest(name: string): AgentProfileManifest {
  return {
    name,
    clone_mode: "plain",
    tools: [],
    prompt: null,
    forward_progress_events: [],
    resources: { cpu: 1, memory: "1GiB" },
  };
}

function loadExtension(dir: string, name: string): LoadResult<ToolCatalog | null> {
  const path = join(dir, "tool-catalog.json");
  if (!existsSync(path)) return { value: null, problems: [] };
  try {
    return { value: readToolCatalogFile(path, "tool-catalog.json"), problems: [] };
  } catch (error) {
    return { value: null, problems: [`(definition '${name}') ${(error as Error).message}`] };
  }
}

function loadCredentialBindings(dir: string, name: string): LoadResult<CredentialBinding[]> {
  const path = join(dir, "credentials.json");
  if (!existsSync(path)) return { value: [], problems: [] };
  let parsed: unknown;
  try {
    parsed = JSON.parse(readFileSync(path, "utf8"));
  } catch (error) {
    return { value: [], problems: [`(definition '${name}') credentials.json is unreadable or not JSON — ${(error as Error).message}`] };
  }
  if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) {
    return { value: [], problems: [`(definition '${name}') credentials.json must be a JSON object`] };
  }
  const bindings = (parsed as Record<string, unknown>).bindings;
  if (!Array.isArray(bindings)) {
    return { value: [], problems: [`(definition '${name}') credentials.json: 'bindings' must be an array`] };
  }
  const value: CredentialBinding[] = [];
  const problems: string[] = [];
  bindings.forEach((raw, index) => {
    if (raw === null || typeof raw !== "object" || Array.isArray(raw)) {
      problems.push(`(definition '${name}') credentials.json: bindings[${index}] must be an object`);
      return;
    }
    const b = raw as Record<string, unknown>;
    try {
      value.push({
        name: read(b, "name").required().nonEmpty().asString(),
        env: read(b, "env").required().nonEmpty().asString(),
        target: read(b, "target").required().nonEmpty().asString(),
      });
    } catch (error) {
      problems.push(`(definition '${name}') credentials.json: bindings[${index}] — ${(error as Error).message}`);
    }
  });
  return { value, problems };
}

/** Reads the definition's optional mcp.json — extra MCP server entries merged over
 * the generated communication-only file at materialization. Entries are opaque
 * server configs (the package does not interpret them); only the envelope, the
 * generated-name collision and per-entry object shape are validated. */
function loadMcpServers(dir: string, name: string): LoadResult<Record<string, unknown>> {
  const path = join(dir, "mcp.json");
  if (!existsSync(path)) return { value: {}, problems: [] };
  let parsed: unknown;
  try {
    parsed = JSON.parse(readFileSync(path, "utf8"));
  } catch (error) {
    return { value: {}, problems: [`(definition '${name}') mcp.json is unreadable or not JSON — ${(error as Error).message}`] };
  }
  if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) {
    return { value: {}, problems: [`(definition '${name}') mcp.json must be a JSON object`] };
  }
  const servers = (parsed as Record<string, unknown>).mcpServers;
  if (servers === null || typeof servers !== "object" || Array.isArray(servers)) {
    return { value: {}, problems: [`(definition '${name}') mcp.json: 'mcpServers' must be an object`] };
  }
  const value: Record<string, unknown> = {};
  const problems: string[] = [];
  for (const [serverName, entry] of Object.entries(servers as Record<string, unknown>)) {
    if (entry === null || typeof entry !== "object" || Array.isArray(entry)) {
      problems.push(`(definition '${name}') mcp.json: 'mcpServers.${serverName}' must be an object`);
      continue;
    }
    if (serverName === "communication") {
      problems.push(
        `(definition '${name}') mcp.json: server entry 'communication' collides with the generated entry`,
      );
      continue;
    }
    value[serverName] = entry;
  }
  return { value, problems };
}
