import { describe, expect, it } from "vitest";
import { resolveRoutePolicy } from "./route-policy.ts";

const readBoot = (path: string) => `boot instructions from ${path}`;
const warn = (line: string) => { warnings.push(line); };
const warnings: string[] = [];

describe("resolveRoutePolicy", () => {
  it("intersects the manifest tools with the communication vocabulary", () => {
    const policy = resolveRoutePolicy({
      forward_progress_events: ["tool_started", "agent_settled"],
      tools: ["report_progress", "read_doc", "bash", "stale_tool"],
    }, readBoot, warn);
    expect([...policy.routeTools].sort()).toEqual(["report_progress"]);
    expect([...policy.forwardEvents].sort()).toEqual(["agent_settled", "tool_started"]);
    expect(policy.initialPrompt).toBe("");
  });

  it("reads the boot-instructions file when the manifest declares one", () => {
    const policy = resolveRoutePolicy({
      initial_prompt: "/opt/pi-agent/profile/BOOT.md",
      tools: ["report_completion"],
    }, readBoot, warn);
    expect(policy.initialPrompt).toBe("boot instructions from /opt/pi-agent/profile/BOOT.md");
    expect([...policy.routeTools]).toEqual(["report_completion"]);
  });

  it("warns and continues without the boot section when the file is unreadable", () => {
    const policy = resolveRoutePolicy({
      initial_prompt: "/missing/BOOT.md",
    }, () => { throw new Error("ENOENT"); }, warn);
    expect(policy.initialPrompt).toBe("");
    expect(warnings).toHaveLength(1);
    expect(warnings[0]).toMatch(/initial_prompt file unreadable/);
  });

  it("a missing, non-array, or mixed field forwards nothing", () => {
    expect([...resolveRoutePolicy(null, readBoot, warn).forwardEvents]).toEqual([]);
    expect([...resolveRoutePolicy({}, readBoot, warn).forwardEvents]).toEqual([]);
    expect([...resolveRoutePolicy({ forward_progress_events: "tool_started" }, readBoot, warn).forwardEvents]).toEqual([]);
    expect([...resolveRoutePolicy({ forward_progress_events: [1, "tool_started"] }, readBoot, warn).forwardEvents])
      .toEqual(["tool_started"]);
  });

  it("an invalid manifest yields an empty policy", () => {
    const policy = resolveRoutePolicy("nope" as never, readBoot, warn);
    expect([...policy.routeTools]).toEqual([]);
    expect(policy.initialPrompt).toBe("");
  });
});
