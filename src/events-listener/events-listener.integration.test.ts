import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createAgentEventsListener } from "./events-listener.ts";

import type { AgentEvent } from "./events-listener.type.ts";
const runEventBody = {
  sessionId: "session-1",
  eventId: "event-1",
  type: "agent_started",
  occurredAt: new Date().toISOString(),
  payload: { progress: 1 },
};

const runEvent = { route: "events", body: runEventBody } as const;

describe("RunEventsListener integration", () => {
  let port: number;
  const received: AgentEvent[] = [];

  const post = async (init: { headers?: Record<string, string>; body?: string }) =>
    fetch(`http://127.0.0.1:${port}/events`, {
      method: "POST",
      headers: { "content-type": "application/json", ...init.headers },
      body: init.body ?? JSON.stringify(runEvent),
    });

  beforeAll(async () => {
    const listener = createAgentEventsListener({
      port: 0,
      authorize: (runToken) => runToken === "token-1",
      onAgentEvent: async (event) => {
        received.push(event);
      },
    });
    port = await listener.start();
    afterAll(() => listener.stop());
  });

  it("accepts an authorized delivery and hands the AgentEvent to the handler", async () => {
    const response = await post({ headers: { "x-run-token": "token-1" } });
    expect(response.status).toBe(200);
    expect(received).toEqual([{ route: "events", body: runEventBody }]);
  });

  it("rejects a delivery without a run token", async () => {
    const response = await post({});
    expect(response.status).toBe(403);
  });

  it("rejects a delivery with an unknown run token", async () => {
    const response = await post({ headers: { "x-run-token": "token-2" } });
    expect(response.status).toBe(403);
  });

  it("rejects a delivery when authorize throws", async () => {
    const listener = createAgentEventsListener({
      port: 0,
      authorize: () => {
        throw new Error("registry unavailable");
      },
      onAgentEvent: () => undefined,
    });
    const failingPort = await listener.start();
    try {
      const response = await fetch(`http://127.0.0.1:${failingPort}/events`, {
        method: "POST",
        body: JSON.stringify(runEvent),
      });
      expect(response.status).toBe(403);
    } finally {
      await listener.stop();
    }
  });

  it("answers 500 when onAgentEvent rejects", async () => {
    const listener = createAgentEventsListener({
      port: 0,
      authorize: () => true,
      onAgentEvent: () => Promise.reject(new Error("downstream failure")),
    });
    const failingPort = await listener.start();
    try {
      const response = await fetch(`http://127.0.0.1:${failingPort}/events`, {
        method: "POST",
        headers: { "x-run-token": "token-1" },
        body: JSON.stringify(runEvent),
      });
      expect(response.status).toBe(500);
    } finally {
      await listener.stop();
    }
  });

  it("answers 200 only after onAgentEvent resolves", async () => {
    let resolveHandler: () => void;
    const handled = new Promise<void>((resolve) => {
      resolveHandler = resolve;
    });
    const listener = createAgentEventsListener({
      port: 0,
      authorize: () => true,
      onAgentEvent: () => handled,
    });
    const slowPort = await listener.start();
    try {
      let response: Response | undefined;
      const request = fetch(`http://127.0.0.1:${slowPort}/events`, {
        method: "POST",
        body: JSON.stringify(runEvent),
      }).then((result) => {
        response = result;
      });
      await new Promise((resolve) => setTimeout(resolve, 100));
      expect(response).toBeUndefined();
      resolveHandler!();
      await request;
      expect(response!.status).toBe(200);
    } finally {
      await listener.stop();
    }
  });

  it("serves concurrent deliveries without serializing them", async () => {
    const started: number[] = [];
    const listener = createAgentEventsListener({
      port: 0,
      authorize: () => true,
      onAgentEvent: async (event) => {
        started.push(event.body.sessionId.length);
        await new Promise((resolve) => setTimeout(resolve, 200));
      },
    });
    const concurrentPort = await listener.start();
    try {
      const first = fetch(`http://127.0.0.1:${concurrentPort}/events`, {
        method: "POST",
        body: JSON.stringify({ route: "events", body: { ...runEventBody, sessionId: "session-1" } }),
      });
      const second = fetch(`http://127.0.0.1:${concurrentPort}/events`, {
        method: "POST",
        body: JSON.stringify({ route: "events", body: { ...runEventBody, sessionId: "session-22" } }),
      });
      const startedAt = Date.now();
      const responses = await Promise.all([first, second]);
      const elapsed = Date.now() - startedAt;
      expect(responses.map((response) => response.status)).toEqual([200, 200]);
      expect(elapsed).toBeLessThan(400);
    } finally {
      await listener.stop();
    }
  });

  it("rejects malformed JSON", async () => {
    const response = await post({ headers: { "x-run-token": "token-1" }, body: "{not json" });
    expect(response.status).toBe(400);
  });

  it("rejects an unknown route", async () => {
    const response = await post({
      headers: { "x-run-token": "token-1" },
      body: JSON.stringify({ route: "webhook", body: runEventBody }),
    });
    expect(response.status).toBe(400);
  });

  it.each(["completed", "failed", "cancelled"] as const)("accepts the %s terminal route", async (route) => {
    const response = await post({
      headers: { "x-run-token": "token-1" },
      body: JSON.stringify({ route, body: runEventBody }),
    });
    expect(response.status).toBe(200);
  });

  it("answers 404 for other endpoints and methods", async () => {
    expect((await fetch(`http://127.0.0.1:${port}/events`, { method: "GET" })).status).toBe(404);
    expect((await fetch(`http://127.0.0.1:${port}/other`, { method: "POST", body: "{}" })).status).toBe(404);
  });
});
