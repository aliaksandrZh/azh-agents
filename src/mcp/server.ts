import { jsonSchema, argumentValidator, hint, type ArgumentIssue } from "./schemas.ts";
import { TOOLS_CATALOG, type CatalogTool, type ToolCatalog } from "../tools/catalog.ts";

export interface RegisteredTool {
  name: string;
  kind: CatalogTool["kind"];
  description: string;
  inputSchema: ReturnType<typeof jsonSchema>;
  /** Returns argument issues; empty means the call is valid. */
  validate: (args: unknown) => ArgumentIssue[];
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

export function registerTools(
  manifest: unknown,
  guard?: () => string | null,
  catalog: ToolCatalog = TOOLS_CATALOG,
): Map<string, RegisteredTool> {
  const listed = (manifest as { tools?: unknown } | null)?.tools;
  if (!Array.isArray(listed) || listed.some((t) => typeof t !== "string"))
    throw new Error("agent.json: 'tools' must be an array of tool names");
  const registered = new Map<string, RegisteredTool>();
  for (const name of listed as string[]) {
    const spec: CatalogTool | undefined = catalog.tools[name];
    if (!spec) continue; // not a communication tool of this agent's catalog
    registered.set(name, {
      name,
      kind: spec.kind,
      description: spec.description,
      inputSchema: jsonSchema(spec),
      validate: argumentValidator(name, spec, guard),
    });
  }
  return registered;
}

export function describeIssue(toolName: string, issue: ArgumentIssue): string {
  return `${toolName}: invalid '${issue.path}' — ${issue.message}`;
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
        tools: [...registered.values()].map(({ validate: _validate, ...listed }) => listed),
      };
    case "tools/call": {
      const tool = registered.get(message.params?.name as string);
      if (!tool)
        return { __error: [-32602, `tool '${(message.params?.name as string) ?? "(none)"}' is not registered for this agent`] };
      const issues = tool.validate(message.params?.arguments ?? {});
      if (issues.length > 0) return { __error: [-32602, describeIssue(tool.name, issues[0]!)] };
      return { content: [{ type: "text", text: hint(tool.name, tool.kind) }] };
    }
    default:
      return { __error: [-32601, `unknown method: ${(message.method as string) ?? "(none)"}`] };
  }
}
