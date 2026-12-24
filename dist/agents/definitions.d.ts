import { type AgentProfile } from "./profile.ts";
export type { AgentProfile, AgentProfileManifest, CredentialBinding } from "./profile.ts";
export interface MaterializeOptions {
    /** Directory holding the consumer's agent definitions — one subdirectory per agent. */
    definitionsDir: string;
    mcpBundlePath?: string;
    manifestArgPath?: string;
}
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
export declare function loadDefinition(name: string, definitionsDir: string): AgentProfile;
/**
 * Materializes one agent definition into a target directory: the profile manifest as
 * agent.json, the merged tool catalog as tools-catalog.json, the credential bindings
 * as credentials.json (when any), the generated mcp.json, and the definition's assets
 * verbatim. The caller owns the target; image-internal layouts are not part of any
 * public contract.
 */
export declare function materializeAgentProfile(name: string, targetDir: string, options: MaterializeOptions): void;
/** Low-level materialization of an already-loaded profile — the provisioner materializes
 * once and reuses the loaded definition for its hooks. */
export declare function materializeProfile(profile: AgentProfile, targetDir: string, options?: Pick<MaterializeOptions, "mcpBundlePath" | "manifestArgPath">): void;
