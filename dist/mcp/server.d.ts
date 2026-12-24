import type { z } from "zod";
import { jsonSchema } from "./schemas.ts";
export interface RegisteredTool {
    name: string;
    description: string;
    inputSchema: ReturnType<typeof jsonSchema>;
    schema: z.ZodTypeAny;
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
export declare function registerTools(manifest: unknown, guard?: () => string | null): Map<string, RegisteredTool>;
export declare function describeIssue(toolName: string, zodError: z.ZodError): string;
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
