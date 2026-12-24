import { describe, expect, it } from "vitest";
import { registerTools, handleMessage, describeIssue, workspaceGuard } from "./server.ts";
import { zodSchema, jsonSchema } from "./schemas.ts";

const listRequest = { id: 2, method: "tools/list", params: null };
const call = (name: string, args: unknown) => ({ id: 3, method: "tools/call", params: { name, arguments: args } });

function tools(names: string[]): ReturnType<typeof registerTools> {
  return registerTools({ name: "tester", tools: names });
}

describe("registerTools", () => {
  it("registers only the manifest's communication tools; unlisted and unknown names are not registered", () => {
    const registered = tools([
      "report_completion", "report_progress", "report_blocker", "stale_tool",
    ]);
    expect([...registered.keys()]).toEqual(["report_completion", "report_progress", "report_blocker"]);
    for (const tool of registered.values()) {
      expect(typeof tool.description).toBe("string");
      expect(tool.inputSchema.type).toBe("object");
      expect("schema" in tool).toBe(true);
    }
  });

  it("throws on a manifest without a tools array", () => {
    expect(() => registerTools({ name: "tester" })).toThrow(/'tools' must be an array/);
    expect(() => registerTools(null)).toThrow(/'tools' must be an array/);
  });
});

describe("handleMessage", () => {
  it("initialize answers with the communication-channel server info; notifications get no reply", () => {
    const registered = tools(["report_completion"]);
    expect(handleMessage(registered, { method: "notifications/initialized" })).toBeNull();
    const result = handleMessage(registered, { id: 1, method: "initialize", params: {} }) as Record<string, unknown>;
    expect((result.serverInfo as Record<string, unknown>).name).toBe("communication-channel");
    expect(result.protocolVersion).toBe("2024-11-05");
  });

  it("tools/list returns the registered tools without internals", () => {
    const registered = tools(["report_progress"]);
    const result = handleMessage(registered, listRequest) as { tools: { name: string; inputSchema: unknown; schema?: unknown }[] };
    expect(result.tools.map((t) => t.name)).toEqual(["report_progress"]);
    expect(result.tools[0]!.inputSchema).toEqual(jsonSchema({ ...TOOLS_SPEC.report_progress! }));
    expect(result.tools[0]!.schema).toBeUndefined();
  });

  it("a valid payload succeeds with the acknowledgment hint (report_progress)", () => {
    const registered = tools(["report_progress"]);
    const result = handleMessage(registered, call("report_progress", { status: "implementing" })) as {
      content: { type: string; text: string }[];
    };
    expect(result.content[0]!.text).toMatch(/Recorded: report_progress/);
    expect(result.content[0]!.text).toMatch(/signal only/);
  });

  it("an invalid payload is an error naming the offending field", () => {
    const registered = tools(["report_blocker", "report_progress", "report_completion"]);
    const results = [
      handleMessage(registered, call("report_progress", { status: "implementing", note: "n" })),
      handleMessage(registered, call("report_completion", { summary: "sneaky payload" })),
    ] as { __error: [number, string] }[];
    for (const result of results) {
      expect(result.__error[0]).toBe(-32602);
      expect(result.__error[1]).toMatch(/^report_progress|^report_completion/);
    }
    expect(results[0]!.__error[1]).toMatch(/note/);
    expect(results[1]!.__error[1]).toMatch(/summary/);
  });

  it("calling an unlisted or unknown tool is rejected", () => {
    const registered = tools(["report_progress"]);
    const result = handleMessage(registered, call("request_decision", {})) as { __error: [number, string] };
    expect(result.__error[0]).toBe(-32602);
    expect(result.__error[1]).toMatch(/not registered/);
    const unknown = handleMessage(registered, call("bash", {})) as { __error: [number, string] };
    expect(unknown.__error[1]).toMatch(/not registered/);
  });

  it("unknown methods are method-not-found errors", () => {
    const registered = tools([]);
    const result = handleMessage(registered, { id: 9, method: "resources/list", params: null }) as { __error: [number, string] };
    expect(result.__error[0]).toBe(-32601);
  });
});

const TOOLS_SPEC = {
  report_progress: {
    carrier: "communication" as const,
    kind: "ack" as const,
    description: "Report where the work stands",
    fields: [{ name: "status", type: "string" as const, required: true }],
  },
};

describe("describeIssue", () => {
  it("names the offending field of the first zod issue", () => {
    const parsed = zodSchema({ ...TOOLS_SPEC.report_progress! }).safeParse({ note: "n" });
    if (parsed.success) throw new Error("expected the parse to fail");
    const message = describeIssue("report_progress", parsed.error);
    expect(message).toMatch(/^report_progress: invalid/);
  });
});

describe("workspaceGuard", () => {
  const guardReason = workspaceGuard("/workspace", "main", () => "main")();
  const guardPushed = workspaceGuard("/workspace", "main", (args) => {
    if (args.includes("rev-parse") && args.includes("--abbrev-ref")) return "agent/1-fix";
    if (args.includes("rev-parse")) return "head-sha";
    return "head-sha\trefs/heads/agent/1-fix";
  })();

  it("blocks the default branch", () => {
    expect(guardReason).toMatch(/default branch 'main'/);
  });

  it("passes a pushed agent branch", () => {
    expect(guardPushed).toBeNull();
  });

  it("reports an unpushed branch", () => {
    const reason = workspaceGuard("/workspace", "main", (args) => {
      if (args.includes("rev-parse") && args.includes("--abbrev-ref")) return "agent/1-fix";
      if (args.includes("rev-parse")) return "local-sha";
      return "remote-sha\trefs/heads/agent/1-fix";
    })();
    expect(reason).toMatch(/missing on origin or HEAD is unpushed/);
  });

  it("fails closed without a git repository", () => {
    const reason = workspaceGuard("/workspace", "main", () => { throw new Error("no repo"); })();
    expect(reason).toMatch(/no git repository state/);
  });
});
