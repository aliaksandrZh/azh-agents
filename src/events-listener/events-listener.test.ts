import { describe, expect, it } from "vitest";
import { parseAgentEvent } from "./events-listener.parse.ts";

const runEventBody = {
  sessionId: "session-1",
  eventId: "event-1",
  type: "agent_started",
  occurredAt: new Date().toISOString(),
  payload: { progress: 1 },
};

describe("parseAgentEvent", () => {
  it("parses a delivered AgentEvent", () => {
    const event = parseAgentEvent({ route: "events", body: runEventBody });
    expect(event).toEqual({
      route: "events",
      body: {
        sessionId: "session-1",
        eventId: "event-1",
        type: "agent_started",
        occurredAt: runEventBody.occurredAt,
        payload: { progress: 1 },
      },
    });
  });

  it.each([
    ["non-object envelope", "events"],
    ["missing body", { route: "events" }],
    ["non-object body", { route: "events", body: "events" }],
    ["unknown route", { route: "webhook", body: runEventBody }],
    ["non-string route", { route: 1, body: runEventBody }],
    ["missing sessionId", { route: "events", body: { ...runEventBody, sessionId: undefined } }],
    ["empty sessionId", { route: "events", body: { ...runEventBody, sessionId: "" } }],
    ["missing eventId", { route: "events", body: { ...runEventBody, eventId: undefined } }],
    ["missing type", { route: "events", body: { ...runEventBody, type: undefined } }],
    ["missing occurredAt", { route: "events", body: { ...runEventBody, occurredAt: undefined } }],
    ["missing payload", { route: "events", body: { ...runEventBody, payload: undefined } }],
    ["non-object payload", { route: "events", body: { ...runEventBody, payload: 1 } }],
  ])("rejects %s", (_name, raw) => {
    expect(parseAgentEvent(raw)).toBeNull();
  });
});
