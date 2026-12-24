import { jsonSchema, type ArgumentIssue } from "./schemas.ts";
import { type CatalogTool, type ToolCatalog } from "../tools/catalog.ts";
export interface RegisteredTool {
    name: string;
    kind: CatalogTool["kind"];
    description: string;
    inputSchema: ReturnType<typeof jsonSchema>;
    /** Returns argument issues; empty means the call is valid. */
    validate: (args: unknown) => ArgumentIssue[];
}
export type GitRunner = (args: string[], options?: {
    cwd?: string;
}) => string;
/**
 * The workspace guard behind CC_COMPLETION_GUARD: before the Orchestrator ever sees a delivery
 * call, the workspace git state must be delivery-ready — the agent branch exists, is not the
 * default branch, and its local HEAD is pushed to origin. A violation returns the failure
 * reason (the failure flows through the same issue path as a field error, surfacing to the
 * agent as an isError tool result). `defaultBranch` comes from GIT_DEFAULT_BRANCH; without it
 * only the repository is checked.
 */
export declare function workspaceGuard(workspace: string, defaultBranch: string | undefined, run: GitRunner): () => string | null;
export declare function registerTools(manifest: unknown, guard?: () => string | null, catalog?: ToolCatalog): Map<string, RegisteredTool>;
export declare function describeIssue(toolName: string, issue: ArgumentIssue): string;
interface JsonRpcResult {
    [key: string]: unknown;
}
interface JsonRpcError {
    __error: [number, string];
}
export declare function handleMessage(registered: Map<string, RegisteredTool>, message: {
    id?: unknown;
    method?: unknown;
    params?: {
        name?: unknown;
        arguments?: unknown;
        protocolVersion?: unknown;
    } | null;
}): JsonRpcResult | JsonRpcError | null;
export {};
