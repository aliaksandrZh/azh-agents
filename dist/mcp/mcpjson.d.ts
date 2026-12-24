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
export declare function generateMcpJson(manifest: unknown, options?: McpJsonOptions): McpJson;
