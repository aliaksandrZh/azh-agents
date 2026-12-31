import { describe, expect, it } from "vitest";
import { generateMcpJson, mergeMcpJson } from "./mcpjson.ts";

describe("generateMcpJson", () => {
  it("the communication entry runs the bundle with the manifest; no github server (T4)", () => {
    const json = generateMcpJson({
      name: "azh-worker",
      tools: ["report_completion", "report_progress", "report_pr_creation"],
    }, { bundle: "/opt/x/dist/mcp/server.mjs", manifestArg: "/opt/x/agent.json" });
    expect(json.mcpServers.communication.args).toEqual(["/opt/x/dist/mcp/server.mjs", "/opt/x/agent.json"]);
    expect(json.mcpServers.communication.command).toBe("node");
    expect("github" in json.mcpServers).toBe(false);
  });

  it("uses the baked defaults without options", () => {
    const json = generateMcpJson({ tools: [] });
    expect(json.mcpServers.communication.args).toEqual([
      "/opt/agent-runtime/dist/mcp/cli.js",
      "/opt/pi-agent/profile/agent.json",
    ]);
    expect(json.mcpServers.communication.exposure).toBe("direct");
  });

  it("rejects a manifest without a tools array", () => {
    expect(() => generateMcpJson({ name: "x" })).toThrow(/'tools' must be an array/);
    expect(() => generateMcpJson(null)).toThrow(/'tools' must be an array/);
    expect(() => generateMcpJson({ tools: [1, 2] })).toThrow(/'tools' must be an array/);
  });
});

describe("mergeMcpJson", () => {
  const generated = () => generateMcpJson({ tools: ["report_progress"] });

  it("adds the definition's extra server entries over the generated file", () => {
    const merged = mergeMcpJson(generated(), {
      github: { command: "node", args: ["/opt/github-mcp/cli.js"] },
    });
    expect(Object.keys(merged.mcpServers)).toEqual(["communication", "github"]);
    expect(merged.mcpServers.communication.exposure).toBe("direct");
  });

  it("rejects a collision with a generated server name instead of overriding", () => {
    expect(() => mergeMcpJson(generated(), { communication: { command: "x" } }))
      .toThrow(/'communication' collides with the generated entry/);
  });
});
