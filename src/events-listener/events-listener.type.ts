import type { RunEventBody } from "../bridge/event-mapper.ts";

export const AGENT_EVENT_ROUTES = {
  events: "events",
  tool: "tool",
  heartbeat: "heartbeat",
  completed: "completed",
  failed: "failed",
  cancelled: "cancelled",
} as const;

export type AgentEventRoute = (typeof AGENT_EVENT_ROUTES)[keyof typeof AGENT_EVENT_ROUTES];

export const TERMINAL_AGENT_EVENT_ROUTES = [
  AGENT_EVENT_ROUTES.completed,
  AGENT_EVENT_ROUTES.failed,
  AGENT_EVENT_ROUTES.cancelled,
] as const;

export type TerminalAgentEventRoute = (typeof TERMINAL_AGENT_EVENT_ROUTES)[number];

export interface AgentEvent {
  route: AgentEventRoute;
  body: RunEventBody & { sessionId: string };
}

export interface AgentEventsListenerConfig {
  port: number;
  authorize: (runToken: string | undefined) => boolean | Promise<boolean>;
  onAgentEvent: (event: AgentEvent) => void | Promise<void>;
}

export interface AgentEventsListener {
  start(): Promise<number>;
  stop(): Promise<void>;
}
