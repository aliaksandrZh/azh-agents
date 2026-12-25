import type { RUN_EVENT_TYPES } from "./event-mapper.constant.ts";

export type RunEventType = (typeof RUN_EVENT_TYPES)[keyof typeof RUN_EVENT_TYPES];

export interface RunEventPayload {
  [key: string]: unknown;
}

export interface RunEventBody {
  eventId: string;
  type: RunEventType;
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
