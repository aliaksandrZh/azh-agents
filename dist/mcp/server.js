import { jsonSchema, argumentValidator, hint } from "./schemas.js";
import { TOOLS_CATALOG } from "../tools/catalog.js";
/**
 * The workspace guard behind CC_COMPLETION_GUARD: before the Orchestrator ever sees a delivery
 * call, the workspace git state must be delivery-ready — the agent branch exists, is not the
 * default branch, and its local HEAD is pushed to origin. A violation returns the failure
 * reason (the failure flows through the same issue path as a field error, surfacing to the
 * agent as an isError tool result). `defaultBranch` comes from GIT_DEFAULT_BRANCH; without it
 * only the repository is checked.
 */
export function workspaceGuard(workspace, defaultBranch, run) {
    return () => {
        try {
            const branch = run(["-C", workspace, "rev-parse", "--abbrev-ref", "HEAD"]).trim();
            if (!defaultBranch || branch !== defaultBranch) {
                const head = run(["-C", workspace, "rev-parse", "HEAD"]).trim();
                const remote = run(["-C", workspace, "ls-remote", "origin", `refs/heads/${branch}`]).trim();
                if (remote.split("\t")[0] !== head)
                    return `branch '${branch}' is missing on origin or HEAD is unpushed — git push, then call again`;
            }
            else {
                return `workspace is on the default branch '${branch}' — create the agent branch ` +
                    "agent/<issue-number>-<short-slug>, commit, push, then call again";
            }
            return null;
        }
        catch {
            return `no git repository state in ${workspace} — cannot verify the agent branch`;
        }
    };
}
export function registerTools(manifest, guard, catalog = TOOLS_CATALOG) {
    const listed = manifest?.tools;
    if (!Array.isArray(listed) || listed.some((t) => typeof t !== "string"))
        throw new Error("agent.json: 'tools' must be an array of tool names");
    const registered = new Map();
    for (const name of listed) {
        const spec = catalog.tools[name];
        if (!spec)
            continue; // not a communication tool of this agent's catalog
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
export function describeIssue(toolName, issue) {
    return `${toolName}: invalid '${issue.path}' — ${issue.message}`;
}
export function handleMessage(registered, message) {
    if (message?.id === undefined)
        return null;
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
            const tool = registered.get(message.params?.name);
            if (!tool)
                return { __error: [-32602, `tool '${message.params?.name ?? "(none)"}' is not registered for this agent`] };
            const issues = tool.validate(message.params?.arguments ?? {});
            if (issues.length > 0)
                return { __error: [-32602, describeIssue(tool.name, issues[0])] };
            return { content: [{ type: "text", text: hint(tool.name, tool.kind) }] };
        }
        default:
            return { __error: [-32601, `unknown method: ${message.method ?? "(none)"}`] };
    }
}
