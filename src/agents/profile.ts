import type { ToolCatalog } from "../tools/catalog.ts";

export type CloneMode = "none" | "plain" | "branch-continue" | "pinned-review";

export const CLONE_MODES: readonly CloneMode[] = ["none", "plain", "branch-continue", "pinned-review"];

export interface AgentProfileManifest {
  name: string;
  clone_mode: CloneMode;
  tools: string[];
  prompt?: string | null;
  forward_progress_events: string[];
  resources: { cpu: number; memory: string };
  require_spec_approval?: boolean;
  system_prompt?: string;
}

export interface CredentialBinding {
  /** Stable credential name inside the definition (e.g. "github-write-pat"). */
  name: string;
  /** Environment variable through which the runtime exposes the credential pointer. */
  env: string;
  /** File target the env var points at — a pointer only; the value is runtime-mounted. */
  target: string;
}

export interface AgentProfile {
  name: string;
  manifest: AgentProfileManifest;
  /** Merged tool catalog: the compiled default plus this definition's extension. */
  toolCatalog: ToolCatalog;
  /** Credential bindings declared by the definition; empty when none. */
  credentials: CredentialBinding[];
  /** Extra MCP server entries declared by the definition's mcp.json, merged over
   * the generated communication-only file at materialization; empty when absent. */
  extraMcpServers: Record<string, unknown>;
  /** Files and directories copied verbatim into the materialized profile. */
  assetNames: string[];
  /** The definition directory this profile was loaded from. */
  sourceDir: string;
}
