import type { z } from "zod";
import { jsonSchema, zodSchema, hint, TOOLS, VOCABULARY } from "./schemas.ts";

export interface RegisteredTool {
  name: string;
  description: string;
  inputSchema: ReturnType<typeof jsonSchema>;
  schema: z.ZodTypeAny;
}

export type GitRunner = (args: string[], options?: { cwd?: string }) => string;

/**
 * The workspace guard behind CC_COMPLETION_GUARD: before the Orchestrator ever sees a delivery
 * call, the workspace git state must be delivery-ready — the agent branch exists, is not the
 * default branch, and its local HEAD is pushed to origin. A violation returns the failure
 * reason (the failure flows through the same issue path as a field error, surfacing to the
 * agent as an isError tool result). `defaultBranch` comes from GIT_DEFAULT_BRANCH; without it
 * only the repository is checked.
 */
export function workspaceGuard(workspace: string, defaultBranch: string | undefined, run: GitRunner): () => string | null {
  return () => {
    try {
      const branch = run(["-C", workspace, "rev-parse", "--abbrev-ref", "HEAD"]).trim();
      if (!defaultBranch || branch !== defaultBranch) {
        const head = run(["-C", workspace, "rev-parse", "HEAD"]).trim();
        const remote = run(["-C", workspace, "ls-remote", "origin", `refs/heads/${branch}`]).trim();
        if (remote.split("\t")[0] !== head)
          return `branch '${branch}' is missing on origin or HEAD is unpushed — git push, then call again`;
      } else {
        return `workspace is on the default branch '${branch}' — create the agent branch ` +
          "agent/<issue-number>-<short-slug>, commit, push, then call again";
      }
      return null;
    } catch {
      return `no git repository state in ${workspace} — cannot verify the agent branch`;
    }
  };
}

export function registerTools(manifest: unknown, guard?: () => string | null): Map<string, RegisteredTool> {
  const listed = (manifest as { tools?: unknown } | null)?.tools;
  if (!Array.isArray(listed) || listed.some((t) => typeof t !== "string"))
    throw new Error("agent.json: 'tools' must be an array of tool names");
  const registered = new Map<string, RegisteredTool>();
  for (const name of listed as string[]) {
    if (!VOCABULARY.has(name)) continue;
    const spec = TOOLS[name]!;
    registered.set(name, {
      name,
      description: spec.description,
      inputSchema: jsonSchema(spec),
      schema: zodSchema({ ...spec, name }, guard),
    });
  }
  return registered;
}

export function describeIssue(toolName: string, zodError: z.ZodError): string {
  const issue = zodError.issues[0]!;
  const path = issue.path.length ? issue.path.join(".") : "(arguments)";
  return `${toolName}: invalid '${path}' — ${issue.message}`;
}

interface JsonRpcResult {
  [key: string]: unknown;
}

interface JsonRpcError {
  __error: [number, string];
}

export function handleMessage(
  registered: Map<string, RegisteredTool>,
  message: { id?: unknown; method?: unknown; params?: { name?: unknown; arguments?: unknown; protocolVersion?: unknown } | null },
): JsonRpcResult | JsonRpcError | null {
  if (message?.id === undefined) return null;
  switch (message.method) {
    case "initialize":
      return {
        protocolVersion: message.params?.protocolVersion ?? "2024-11-05",
        capabilities: { tools: {} },
        serverInfo: { name: "communication-channel", version: "1.0.0" },
      };
    case "tools/list":
      return {
        tools: [...registered.values()].map(({ schema: _schema, ...listed }) => listed),
      };
    case "tools/call": {
      const tool = registered.get(message.params?.name as string);
      if (!tool)
        return { __error: [-32602, `tool '${(message.params?.name as string) ?? "(none)"}' is not registered for this agent`] };
      const parsed = tool.schema.safeParse(message.params?.arguments ?? {});
      if (!parsed.success) return { __error: [-32602, describeIssue(tool.name, parsed.error)] };
      return { content: [{ type: "text", text: hint(tool.name) }] };
    }
    default:
      return { __error: [-32601, `unknown method: ${(message.method as string) ?? "(none)"}`] };
  }
}
