export const RUN_EVENT_TYPES = {
  agent_started: "agent_started",
  turn_started: "turn_started",
  turn_completed: "turn_completed",
  tool_started: "tool_started",
  tool_progress: "tool_progress",
  tool_completed: "tool_completed",
  permission_blocked: "permission_blocked",
  agent_settled: "agent_settled",
  assistant_output: "assistant_output",
} as const;
