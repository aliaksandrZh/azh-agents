import type { RunEventType } from "../bridge/event-mapper.type.ts";
import type { TerminalBody } from "../bridge/terminals.ts";
import { AGENT_EVENT_ROUTES } from "./events-listener.constant.ts";
import type { AgentEvent, AgentEventRoute } from "./events-listener.type.ts";

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const isAgentEventRoute = (value: unknown): value is AgentEventRoute =>
  typeof value === "string" && Object.hasOwn(AGENT_EVENT_ROUTES, value);

const isNonEmptyString = (value: unknown): value is string =>
  typeof value === "string" && value !== "";

export const parseAgentEvent = (raw: unknown): AgentEvent | null => {
  if (!isRecord(raw)) return null;
  if (!isAgentEventRoute(raw.route)) return null;
  const body = raw.body;
  if (!isRecord(body)) return null;
  if (!isNonEmptyString(body.sessionId)) return null;
  switch (raw.route) {
    case AGENT_EVENT_ROUTES.events: {
      if (!isNonEmptyString(body.eventId)) return null;
      if (!isNonEmptyString(body.type)) return null;
      if (!isNonEmptyString(body.occurredAt)) return null;
      if (!isRecord(body.payload)) return null;
      return {
        route: AGENT_EVENT_ROUTES.events,
        body: {
          sessionId: body.sessionId,
          eventId: body.eventId,
          type: body.type as RunEventType,
          occurredAt: body.occurredAt,
          payload: body.payload,
        },
      };
    }
    case AGENT_EVENT_ROUTES.tool: {
      if (!isNonEmptyString(body.eventId)) return null;
      if (!isNonEmptyString(body.occurredAt)) return null;
      if (!isNonEmptyString(body.toolName)) return null;
      if (!isRecord(body.args)) return null;
      return {
        route: AGENT_EVENT_ROUTES.tool,
        body: {
          sessionId: body.sessionId,
          eventId: body.eventId,
          occurredAt: body.occurredAt,
          toolName: body.toolName,
          args: body.args,
        },
      };
    }
    case AGENT_EVENT_ROUTES.heartbeat: {
      if (!isNonEmptyString(body.occurredAt)) return null;
      return {
        route: AGENT_EVENT_ROUTES.heartbeat,
        body: {
          sessionId: body.sessionId,
          occurredAt: body.occurredAt,
        },
      };
    }
    case AGENT_EVENT_ROUTES.completed:
    case AGENT_EVENT_ROUTES.failed:
    case AGENT_EVENT_ROUTES.cancelled: {
      if (!isNonEmptyString(body.eventId)) return null;
      if (!isNonEmptyString(body.occurredAt)) return null;
      return {
        route: raw.route,
        body: body as unknown as TerminalBody,
      };
    }
  }
};
