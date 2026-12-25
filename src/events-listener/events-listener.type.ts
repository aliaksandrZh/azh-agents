import type { RunEventBody } from "../bridge/event-mapper.type.ts";
import type { TerminalBody } from "../bridge/terminals.ts";
import type { AGENT_EVENT_ROUTES, TERMINAL_AGENT_EVENT_ROUTES } from "./events-listener.constant.ts";

export type AgentEventRoute = (typeof AGENT_EVENT_ROUTES)[keyof typeof AGENT_EVENT_ROUTES];

export type TerminalAgentEventRoute = (typeof TERMINAL_AGENT_EVENT_ROUTES)[number];

export interface AgentToolEventBody {
  sessionId: string;
  eventId: string;
  occurredAt: string;
  toolName: string;
  args: Record<string, unknown>;
}

export interface AgentHeartbeatEventBody {
  sessionId: string;
  occurredAt: string;
}

export type AgentEvent =
  | { route: typeof AGENT_EVENT_ROUTES.events; body: RunEventBody & { sessionId: string } }
  | { route: typeof AGENT_EVENT_ROUTES.tool; body: AgentToolEventBody }
  | { route: typeof AGENT_EVENT_ROUTES.heartbeat; body: AgentHeartbeatEventBody }
  | { route: TerminalAgentEventRoute; body: TerminalBody };

export interface AgentEventsListenerConfig {
  port: number;
  authorize: (runToken: string | undefined) => boolean | Promise<boolean>;
  onAgentEvent: (event: AgentEvent) => void | Promise<void>;
}

export interface AgentEventsListener {
  start(): Promise<number>;
  stop(): Promise<void>;
}
