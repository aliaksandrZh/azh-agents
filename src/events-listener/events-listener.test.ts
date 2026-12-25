import { describe, expect, it } from "vitest";
import { parseAgentEvent } from "./events-listener.helper.ts";

const agentEventBody = {
  sessionId: "session-1",
  eventId: "event-1",
  type: "agent_started",
  occurredAt: new Date().toISOString(),
  payload: { progress: 1 },
};

const toolEventBody = {
  sessionId: "session-1",
  eventId: "event-2",
  occurredAt: new Date().toISOString(),
  toolName: "bash",
  args: { command: "ls" },
};

const heartbeatEventBody = {
  sessionId: "session-1",
  occurredAt: new Date().toISOString(),
};

const terminalEventBody = {
  sessionId: "session-1",
  eventId: "event-3",
  occurredAt: new Date().toISOString(),
  result: { summary: "done", branch: "main", commitSha: "abc" },
};

describe("parseAgentEvent", () => {
  it("parses an events delivery", () => {
    expect(parseAgentEvent({ route: "events", body: agentEventBody })).toEqual({
      route: "events",
      body: agentEventBody,
    });
  });

  it("parses a tool delivery", () => {
    expect(parseAgentEvent({ route: "tool", body: toolEventBody })).toEqual({
      route: "tool",
      body: toolEventBody,
    });
  });

  it("parses a heartbeat delivery", () => {
    expect(parseAgentEvent({ route: "heartbeat", body: heartbeatEventBody })).toEqual({
      route: "heartbeat",
      body: heartbeatEventBody,
    });
  });

  it.each(["completed", "failed", "cancelled"] as const)("parses the %s terminal delivery", (route) => {
    expect(parseAgentEvent({ route, body: terminalEventBody })).toEqual({
      route,
      body: terminalEventBody,
    });
  });

  it.each([
    ["non-object envelope", "events"],
    ["missing body", { route: "events" }],
    ["non-object body", { route: "events", body: "events" }],
    ["unknown route", { route: "webhook", body: agentEventBody }],
    ["non-string route", { route: 1, body: agentEventBody }],
    ["missing sessionId", { route: "events", body: { ...agentEventBody, sessionId: undefined } }],
    ["empty sessionId", { route: "heartbeat", body: { ...heartbeatEventBody, sessionId: "" } }],
    ["events: missing eventId", { route: "events", body: { ...agentEventBody, eventId: undefined } }],
    ["events: empty type", { route: "events", body: { ...agentEventBody, type: "" } }],
    ["events: missing occurredAt", { route: "events", body: { ...agentEventBody, occurredAt: undefined } }],
    ["events: missing payload", { route: "events", body: { ...agentEventBody, payload: undefined } }],
    ["events: non-object payload", { route: "events", body: { ...agentEventBody, payload: 1 } }],
    ["tool: missing toolName", { route: "tool", body: { ...toolEventBody, toolName: undefined } }],
    ["tool: empty toolName", { route: "tool", body: { ...toolEventBody, toolName: "" } }],
    ["tool: missing args", { route: "tool", body: { ...toolEventBody, args: undefined } }],
    ["tool: non-object args", { route: "tool", body: { ...toolEventBody, args: 1 } }],
    ["heartbeat: missing occurredAt", { route: "heartbeat", body: { sessionId: "session-1" } }],
    ["terminal: missing eventId", { route: "completed", body: { ...terminalEventBody, eventId: undefined } }],
    ["terminal: missing occurredAt", { route: "failed", body: { ...terminalEventBody, occurredAt: undefined } }],
  ])("rejects %s", (_name, raw) => {
    expect(parseAgentEvent(raw)).toBeNull();
  });
});
