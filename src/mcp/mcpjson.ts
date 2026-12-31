export interface McpJsonOptions {
  bundle?: string;
  manifestArg?: string;
}

export interface McpJson {
  mcpServers: {
    communication: {
      command: string;
      args: string[];
      exposure: "direct";
    };
  };
}

export function generateMcpJson(manifest: unknown, options: McpJsonOptions = {}): McpJson {
  const tools = (manifest as { tools?: unknown } | null)?.tools;
  if (!Array.isArray(tools) || tools.some((t) => typeof t !== "string"))
    throw new Error("agent.json: 'tools' must be an array of tool names");
  return {
    mcpServers: {
      communication: {
        command: "node",
        args: [
          options.bundle ?? "/opt/agent-runtime/dist/mcp/cli.js",
          options.manifestArg ?? "/opt/pi-agent/profile/agent.json",
        ],
        exposure: "direct",
      },
    },
  };
}

/** The server entry names the generated mcp.json owns — definitions may only add. */
const GENERATED_SERVER_NAMES: readonly string[] = ["communication"];

/** Merges a definition's extra server entries over the generated mcp.json. An entry
 * name that collides with a generated one is an error, not a silent override: the
 * generated entry keeps owning the communication server, so definitions never
 * hardcode image-internal paths (which are not a public contract). */
export function mergeMcpJson(generated: McpJson, extraServers: Record<string, unknown>): McpJson {
  const collisions = Object.keys(extraServers).filter((name) => GENERATED_SERVER_NAMES.includes(name));
  if (collisions.length > 0) {
    throw new Error(`mcp.json: server entry '${collisions.join("', '")}' collides with the generated entry`);
  }
  return { mcpServers: { ...generated.mcpServers, ...extraServers } };
}
