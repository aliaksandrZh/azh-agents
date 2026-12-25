export const AGENT_EVENT_ROUTES = {
  events: "events",
  tool: "tool",
  heartbeat: "heartbeat",
  completed: "completed",
  failed: "failed",
  cancelled: "cancelled",
} as const;

export const TERMINAL_AGENT_EVENT_ROUTES = [
  AGENT_EVENT_ROUTES.completed,
  AGENT_EVENT_ROUTES.failed,
  AGENT_EVENT_ROUTES.cancelled,
] as const;
