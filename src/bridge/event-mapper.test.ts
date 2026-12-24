import { describe, expect, it } from "vitest";
import { EventMapper, isSuccessfulToolEnd, normalizeToolName } from "./event-mapper.ts";
import type { RunEventBody } from "./event-mapper.ts";

function mapped(lines: string[]): { emitted: RunEventBody[]; mapper: EventMapper } {
  const emitted: RunEventBody[] = [];
  const mapper = new EventMapper((entry) => emitted.push(entry.body), 5);
  for (const line of lines) mapper.onLine(line);
  return { emitted, mapper };
}

const lines = (records: unknown[]): string[] => records.map((record) => JSON.stringify(record));

describe("EventMapper", () => {
  it("maps the canonical prompt event sequence one to one", () => {
    const { emitted, mapper } = mapped(lines([
      { id: "1", type: "agent_start" },
      { id: "2", type: "turn_start" },
      { id: "3", type: "message_update",
        assistantMessageEvent: { type: "text_delta", contentIndex: 0, delta: "Analyzing " } },
      { id: "4", type: "tool_execution_start", toolCallId: "c1", toolName: "t", args: {} },
      { id: "5", type: "tool_execution_update", toolCallId: "c1" },
      { id: "6", type: "tool_execution_end", toolCallId: "c1", toolName: "t", isError: false },
      { id: "7", type: "turn_end" },
      { id: "8", type: "agent_settled", aborted: false },
      { id: "c1", type: "response", command: "prompt", success: true, data: { disposition: "started" } },
    ]));

    expect(emitted.map((e) => e.type)).toEqual([
      "agent_started", "turn_started", "assistant_output", "tool_started", "tool_progress",
      "tool_completed", "turn_completed", "agent_settled",
    ]);
    expect(mapper.settled).toBe(true);
    const toolCompleted = emitted.find((e) => e.type === "tool_completed")!;
    expect(toolCompleted.payload).toEqual({ toolCallId: "c1", toolName: "t", isError: false });
    expect(emitted.every((e) => typeof e.eventId === "string" && e.eventId.length > 0)).toBe(true);
  });

  it("aggregates text deltas (no per-token events) and flushes on settle", () => {
    const { emitted } = mapped(lines([
      { type: "message_update", assistantMessageEvent: { type: "text_delta", delta: "one " } },
      { type: "message_update", assistantMessageEvent: { type: "text_delta", delta: "two" } },
      { type: "agent_settled", aborted: false },
    ]));
    const assistant = emitted.filter((e) => e.type === "assistant_output");
    expect(assistant).toHaveLength(1);
    expect(assistant[0]!.payload).toEqual({ text: "one two" });
  });

  it("treats thinking deltas, untyped updates, queue updates and empty text as non-events", () => {
    const { emitted } = mapped(lines([
      { type: "message_update", assistantMessageEvent: { type: "thinking_delta", contentIndex: 1, delta: "hmm" } },
      { type: "message_update", delta: "legacy shape" },
      { type: "message_update", assistantMessageEvent: { type: "text_delta", delta: "" } },
      { type: "queue_update", queued: 1 },
      { type: "unknown_stream_type" },
      { type: "response", command: "prompt", success: true, id: "r1" },
    ]));
    expect(emitted).toHaveLength(0);
  });

  it("maps real pi shapes: nested text deltas, top-level tool events", () => {
    const { emitted } = mapped(lines([
      { type: "agent_start" },
      { type: "turn_start" },
      { type: "message_update", usage: {},
        assistantMessageEvent: { type: "text_delta", contentIndex: 0, delta: "Analyzing the issue." } },
      { type: "message_update", usage: {},
        assistantMessageEvent: { type: "thinking_delta", contentIndex: 1, delta: "hmm" } },
      { type: "message_update", usage: {},
        assistantMessageEvent: { type: "toolcall_start", id: "c9", toolName: "mcp__github__add_issue_comment" } },
      { type: "tool_execution_start", toolCallId: "c9", toolName: "mcp__github__add_issue_comment", args: {} },
      { type: "tool_execution_end", toolCallId: "c9", toolName: "mcp__github__add_issue_comment",
        result: {}, isError: false, durationMs: 12 },
      { type: "turn_end", message: {}, toolResults: [] },
      { type: "agent_settled", aborted: false },
    ]));

    expect(emitted.map((e) => e.type)).toEqual([
      "agent_started", "turn_started", "assistant_output", "tool_started", "tool_completed",
      "turn_completed", "agent_settled",
    ]);
    expect(emitted.find((e) => e.type === "assistant_output")!.payload).toEqual({ text: "Analyzing the issue." });
    expect(emitted.find((e) => e.type === "tool_completed")!.payload)
      .toEqual({ toolCallId: "c9", toolName: "mcp__github__add_issue_comment", isError: false });
  });

  it("returns false for non-protocol lines and true for consumed error records", () => {
    const { emitted, mapper } = mapped([
      "not json at all",
      JSON.stringify({ type: "error", code: "x", message: "boom" }),
    ]);
    expect(emitted).toHaveLength(0);
    expect(mapper.settled).toBe(false);
  });

  it("maps permission_denied to permission_blocked and collects the denial", () => {
    const { emitted, mapper } = mapped(lines([
      { type: "agent_start" },
      { type: "permission_denied", toolCallId: "call-1", toolName: "stub_publish", reason: "not allow-listed" },
      { type: "agent_settled", aborted: false },
    ]));

    const blocked = emitted.find((e) => e.type === "permission_blocked");
    expect(blocked).toBeTruthy();
    expect(blocked!.payload).toEqual({
      toolCallId: "call-1", toolName: "stub_publish", reason: "not allow-listed",
    });
    expect(mapper.settled).toBe(true);
    expect([...mapper.deniedToolCallIds]).toEqual(["call-1"]);
    expect([...mapper.deniedToolNames]).toEqual(["stub_publish"]);
  });

  it("stores the tool_execution_start args by call id", () => {
    const { mapper } = mapped(lines([
      { type: "tool_execution_start", toolCallId: "c1", toolName: "report_progress", args: { status: "implementing" } },
    ]));
    expect(mapper.argsByCallId.get("c1")).toEqual({ status: "implementing" });
  });
});

describe("normalizeToolName", () => {
  it("strips the server prefix; a bare name passes through", () => {
    expect(normalizeToolName("mcp__github__add_issue_comment")).toBe("add_issue_comment");
    expect(normalizeToolName("mcp__communication__report_completion")).toBe("report_completion");
    expect(normalizeToolName("bash")).toBe("bash");
  });
});

describe("isSuccessfulToolEnd", () => {
  it("the canonical isError field determines the correlation set", () => {
    const names = new Set<string>();
    const mapper = new EventMapper((entry) => {
      if (entry.body.type === "tool_completed" && isSuccessfulToolEnd(entry.body.payload))
        names.add(normalizeToolName(entry.body.payload.toolName)!);
    }, 5);
    for (const line of lines([
      { type: "tool_execution_end", toolCallId: "ok", toolName: "mcp__communication__report_completion", isError: false },
      { type: "tool_execution_end", toolCallId: "bad", toolName: "mcp__communication__report_completion", isError: true },
    ])) mapper.onLine(line);

    expect([...names]).toEqual(["report_completion"]);
    expect(isSuccessfulToolEnd({ toolCallId: "ok", isError: false })).toBe(true);
    expect(isSuccessfulToolEnd({ toolCallId: "bad", isError: true })).toBe(false);
    expect(isSuccessfulToolEnd({ toolCallId: "x" })).toBe(true);
    expect(isSuccessfulToolEnd(null)).toBe(false);
  });
});
