export function generateMcpJson(manifest, options = {}) {
    const tools = manifest?.tools;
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
