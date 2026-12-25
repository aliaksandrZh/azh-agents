import { AGENT_EVENT_ROUTES, type AgentEvent, type AgentEventRoute } from "./events-listener.type.ts";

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
  if (!isNonEmptyString(body.eventId)) return null;
  if (!isNonEmptyString(body.type)) return null;
  if (!isNonEmptyString(body.occurredAt)) return null;
  if (!isRecord(body.payload)) return null;
  return {
    route: raw.route,
    body: {
      sessionId: body.sessionId,
      eventId: body.eventId,
      type: body.type,
      occurredAt: body.occurredAt,
      payload: body.payload,
    },
  };
};
