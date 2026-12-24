import type { AgentProfile } from "./profile.ts";
export type { AgentProfile, AgentProfileManifest } from "./profile.ts";
export declare const AGENTS: Readonly<Record<string, AgentProfile>>;
export declare function agentProfile(name: string): AgentProfile;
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
export declare function materializeAgentProfile(name: string, targetDir: string, options?: MaterializeOptions): void;
export declare function validateAgentProfile(profile: AgentProfile): string[];
