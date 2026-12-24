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
export declare class EventMapper {
    readonly pendingDeltas: string[];
    settled: boolean;
    readonly deniedToolCallIds: Set<string>;
    readonly deniedToolNames: Set<string>;
    readonly argsByCallId: Map<string, unknown>;
    private readonly emit;
    private readonly eventCadenceSeconds;
    private sequence;
    constructor(emit: EmitEvent, eventCadenceSeconds?: number);
    nextEventId(prefix?: string): string;
    onLine(line: string): boolean;
    flushAggregated(): void;
    private push;
}
export declare function normalizeToolName(name: unknown): string | undefined;
export declare function isSuccessfulToolEnd(payload: unknown): boolean;
