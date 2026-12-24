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
