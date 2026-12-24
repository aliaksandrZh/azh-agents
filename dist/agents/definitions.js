import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { read, validate } from "@aliaksandrzh/azh-ts-toolkit";
import { TOOLS_CATALOG } from "../tools/catalog.js";
import { mergeToolCatalogs, readToolCatalogFile } from "../tools/catalog-file.js";
import { generateMcpJson } from "../mcp/mcpjson.js";
import { CLONE_MODES } from "./profile.js";
const MANIFEST_ASSETS = ["agent.json", "tool-catalog.json", "credentials.json"];
/**
 * Loads and validates one agent definition. There are no built-in agents: everything
 * comes from the definitions directory, one subdirectory per agent, holding
 *
 *   agent.json          — the profile manifest (required)
 *   tool-catalog.json   — extension of the compiled default tool catalog (optional)
 *   credentials.json    — credential bindings, pointers only (optional)
 *   everything else     — assets copied verbatim into the materialized profile
 *
 * Validation is toolkit-only and collects every problem; an invalid definition never
 * reaches materialization or a build.
 */
export function loadDefinition(name, definitionsDir) {
    const dir = join(definitionsDir, name);
    if (!existsSync(dir)) {
        throw new Error(`agent definition '${name}' not found under ${definitionsDir}`);
    }
    const manifest = loadManifest(dir, name);
    const extension = loadExtension(dir, name);
    const credentials = loadCredentialBindings(dir, name);
    const problems = [manifest.problems, extension.problems, credentials.problems].flat();
    if (problems.length > 0) {
        throw new Error(`agent definition '${name}' is invalid — ${problems.join("; ")}`);
    }
    const merged = mergeToolCatalogs(TOOLS_CATALOG, extension.value ?? { tools: {} });
    if (merged.problems.length > 0) {
        throw new Error(`agent definition '${name}' is invalid — ${merged.problems.join("; ")}`);
    }
    const undeclared = manifest.value.tools.filter((tool) => !merged.catalog.tools[tool]);
    if (undeclared.length > 0) {
        throw new Error(`agent definition '${name}': tools not declared in the (default + extension) tool catalog: ${undeclared.join(", ")}`);
    }
    return {
        name,
        manifest: manifest.value,
        toolCatalog: merged.catalog,
        credentials: credentials.value,
        assetNames: readdirSync(dir).filter((entry) => !MANIFEST_ASSETS.includes(entry)),
        sourceDir: dir,
    };
}
/**
 * Materializes one agent definition into a target directory: the profile manifest as
 * agent.json, the merged tool catalog as tools-catalog.json, the credential bindings
 * as credentials.json (when any), the generated mcp.json, and the definition's assets
 * verbatim. The caller owns the target; image-internal layouts are not part of any
 * public contract.
 */
export function materializeAgentProfile(name, targetDir, options) {
    materializeProfile(loadDefinition(name, options.definitionsDir), targetDir, options);
}
/** Low-level materialization of an already-loaded profile — the provisioner materializes
 * once and reuses the loaded definition for its hooks. */
export function materializeProfile(profile, targetDir, options = {}) {
    rmSync(targetDir, { recursive: true, force: true });
    mkdirSync(targetDir, { recursive: true });
    for (const asset of profile.assetNames) {
        cpSync(join(profile.sourceDir, asset), join(targetDir, asset), { recursive: true });
    }
    writeFileSync(join(targetDir, "agent.json"), JSON.stringify(profile.manifest, null, 2) + "\n");
    writeFileSync(join(targetDir, "tools-catalog.json"), JSON.stringify(profile.toolCatalog, null, 2) + "\n");
    if (profile.credentials.length > 0) {
        writeFileSync(join(targetDir, "credentials.json"), JSON.stringify({ bindings: profile.credentials }, null, 2) + "\n");
    }
    const mcpJson = generateMcpJson(profile.manifest, {
        bundle: options.mcpBundlePath ?? "/opt/agent-runtime/dist/mcp/cli.js",
        manifestArg: options.manifestArgPath ?? join(targetDir, "agent.json"),
    });
    writeFileSync(join(targetDir, "mcp.json"), JSON.stringify(mcpJson, null, 2) + "\n");
}
function loadManifest(dir, name) {
    const path = join(dir, "agent.json");
    if (!existsSync(path)) {
        return { value: emptyManifest(name), problems: [`agent.json is missing under ${dir}`] };
    }
    let raw;
    try {
        raw = JSON.parse(readFileSync(path, "utf8"));
    }
    catch (error) {
        return { value: emptyManifest(name), problems: [`agent.json is unreadable or not JSON — ${error.message}`] };
    }
    return validateManifest(raw, name);
}
function validateManifest(raw, agentName) {
    if (raw === null || typeof raw !== "object" || Array.isArray(raw)) {
        return { value: emptyManifest(agentName), problems: ["agent.json must be a JSON object"] };
    }
    const m = raw;
    const problems = [];
    let manifestName;
    try {
        manifestName = read(m, "name").required().nonEmpty().asString();
    }
    catch (error) {
        return { value: emptyManifest(agentName), problems: [error.message] };
    }
    if (manifestName !== agentName) {
        problems.push(`agent.json: 'name' '${manifestName}' does not match the definition directory '${agentName}'`);
    }
    let cloneMode;
    try {
        cloneMode = validate(m.clone_mode, "agent.json: 'clone_mode'").asEnum(CLONE_MODES);
    }
    catch (error) {
        cloneMode = "plain";
        problems.push(error.message);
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
    if (m.forward_progress_events !== undefined &&
        (!Array.isArray(m.forward_progress_events) || m.forward_progress_events.some((event) => typeof event !== "string"))) {
        problems.push("agent.json: 'forward_progress_events' must be an array of strings");
    }
    const value = {
        name: manifestName,
        clone_mode: cloneMode,
        tools: Array.isArray(m.tools) ? m.tools : [],
        prompt: m.prompt,
        forward_progress_events: Array.isArray(m.forward_progress_events)
            ? m.forward_progress_events
            : [],
        resources: m.resources,
        ...(m.require_spec_approval !== undefined
            ? { require_spec_approval: m.require_spec_approval }
            : {}),
        ...(m.system_prompt !== undefined ? { system_prompt: m.system_prompt } : {}),
    };
    return { value, problems };
}
function validateResources(resources) {
    if (resources === null || typeof resources !== "object" || Array.isArray(resources)) {
        return ["agent.json: 'resources' must be an object"];
    }
    const r = resources;
    const problems = [];
    try {
        read(r, "cpu").required().asNumber().positive();
    }
    catch (error) {
        problems.push(`agent.json: 'resources.${error.message}'`);
    }
    try {
        const memory = read(r, "memory").required().nonEmpty().asString();
        if (!/^\d+[KMGT]iB$/.test(memory)) {
            problems.push("agent.json: 'resources.memory' must look like '2GiB'");
        }
    }
    catch (error) {
        problems.push(`agent.json: 'resources.${error.message}'`);
    }
    return problems;
}
function emptyManifest(name) {
    return {
        name,
        clone_mode: "plain",
        tools: [],
        prompt: null,
        forward_progress_events: [],
        resources: { cpu: 1, memory: "1GiB" },
    };
}
function loadExtension(dir, name) {
    const path = join(dir, "tool-catalog.json");
    if (!existsSync(path))
        return { value: null, problems: [] };
    try {
        return { value: readToolCatalogFile(path, "tool-catalog.json"), problems: [] };
    }
    catch (error) {
        return { value: null, problems: [`(definition '${name}') ${error.message}`] };
    }
}
function loadCredentialBindings(dir, name) {
    const path = join(dir, "credentials.json");
    if (!existsSync(path))
        return { value: [], problems: [] };
    let parsed;
    try {
        parsed = JSON.parse(readFileSync(path, "utf8"));
    }
    catch (error) {
        return { value: [], problems: [`(definition '${name}') credentials.json is unreadable or not JSON — ${error.message}`] };
    }
    if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) {
        return { value: [], problems: [`(definition '${name}') credentials.json must be a JSON object`] };
    }
    const bindings = parsed.bindings;
    if (!Array.isArray(bindings)) {
        return { value: [], problems: [`(definition '${name}') credentials.json: 'bindings' must be an array`] };
    }
    const value = [];
    const problems = [];
    bindings.forEach((raw, index) => {
        if (raw === null || typeof raw !== "object" || Array.isArray(raw)) {
            problems.push(`(definition '${name}') credentials.json: bindings[${index}] must be an object`);
            return;
        }
        const b = raw;
        try {
            value.push({
                name: read(b, "name").required().nonEmpty().asString(),
                env: read(b, "env").required().nonEmpty().asString(),
                target: read(b, "target").required().nonEmpty().asString(),
            });
        }
        catch (error) {
            problems.push(`(definition '${name}') credentials.json: bindings[${index}] — ${error.message}`);
        }
    });
    return { value, problems };
}
