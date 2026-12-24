export interface RunEventPayload {
  [key: string]: unknown;
}

export interface RunEventBody {
  eventId: string;
  type: string;
  occurredAt: string;
  payload: RunEventPayload;
}

export interface RunEvent {
  id: string;
  route: "events";
  body: RunEventBody;
}

export interface EmittedEvent {
  id: string;
  route: "events";
  body: RunEventBody;
}

export type EmitEvent = (event: EmittedEvent) => void;

interface RpcRecord {
  type?: unknown;
  [key: string]: unknown;
}

export class EventMapper {
  readonly pendingDeltas: string[] = [];
  settled = false;
  readonly deniedToolCallIds = new Set<string>();
  readonly deniedToolNames = new Set<string>();
  readonly argsByCallId = new Map<string, unknown>();

  private readonly emit: EmitEvent;
  private readonly eventCadenceSeconds: number;
  private sequence = 0;

  constructor(emit: EmitEvent, eventCadenceSeconds = 5) {
    this.emit = emit;
    this.eventCadenceSeconds = eventCadenceSeconds;
  }

  nextEventId(prefix = "evt"): string {
    this.sequence += 1;
    return `${prefix}-${this.sequence}-${Date.now()}`;
  }

  onLine(line: string): boolean {
    let rpc: RpcRecord;
    try {
      rpc = JSON.parse(line) as RpcRecord;
    } catch {
      return false;
    }
    switch (rpc.type) {
      case "agent_start":
        this.push("agent_started", {});
        break;
      case "turn_start":
        this.push("turn_started", {});
        break;
      case "turn_end":
        this.flushAggregated();
        this.push("turn_completed", {});
        break;
      case "message_update": {
        const streamEvent = rpc.assistantMessageEvent as { type?: unknown; delta?: unknown } | undefined;
        if (streamEvent?.type === "text_delta"
            && typeof streamEvent.delta === "string" && streamEvent.delta.length > 0)
          this.pendingDeltas.push(streamEvent.delta);
        break;
      }
      case "tool_execution_start": {
        this.flushAggregated();
        const toolCallId = rpc.toolCallId;
        if (typeof toolCallId === "string") this.argsByCallId.set(toolCallId, rpc.args ?? {});
        this.push("tool_started", { toolCallId, toolName: rpc.toolName });
        break;
      }
      case "tool_execution_update":
        this.push("tool_progress", { toolCallId: rpc.toolCallId, toolName: rpc.toolName });
        break;
      case "tool_execution_end": {
        this.flushAggregated();
        this.push("tool_completed", {
          toolCallId: rpc.toolCallId,
          toolName: rpc.toolName,
          isError: rpc.isError === true,
        });
        break;
      }
      case "permission_denied": {
        this.flushAggregated();
        const toolCallId = rpc.toolCallId;
        const toolName = rpc.toolName;
        if (typeof toolCallId === "string") this.deniedToolCallIds.add(toolCallId);
        if (typeof toolName === "string") {
          const normalized = normalizeToolName(toolName);
          if (normalized) this.deniedToolNames.add(normalized);
        }
        this.push("permission_blocked", {
          ...(typeof toolCallId === "string" ? { toolCallId } : {}),
          ...(typeof toolName === "string" ? { toolName } : {}),
          ...(typeof rpc.reason === "string" ? { reason: rpc.reason } : {}),
        });
        break;
      }
      case "agent_settled":
        this.flushAggregated();
        this.push("agent_settled", { aborted: rpc.aborted === true });
        this.settled = true;
        break;
      case "error":
        return true;
      default:
        return false;
    }
    return true;
  }

  flushAggregated(): void {
    if (this.pendingDeltas.length === 0) return;
    const text = this.pendingDeltas.join("");
    this.pendingDeltas.length = 0;
    this.push("assistant_output", { text });
  }

  private push(type: string, payload: RunEventPayload): void {
    this.emit({
      id: `evt-${this.sequence}-${Date.now()}`,
      route: "events",
      body: {
        eventId: this.nextEventId(),
        type,
        occurredAt: new Date().toISOString(),
        payload,
      },
    });
  }
}

export function normalizeToolName(name: unknown): string | undefined {
  if (typeof name !== "string") return undefined;
  return name.includes("__") ? name.split("__").pop()! : name;
}

export function isSuccessfulToolEnd(payload: unknown): boolean {
  if (!payload || typeof payload !== "object" || typeof (payload as { toolCallId?: unknown }).toolCallId !== "string")
    return false;
  return (payload as { isError?: unknown }).isError !== true;
}
