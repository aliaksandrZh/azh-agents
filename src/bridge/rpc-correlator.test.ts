import { describe, expect, it } from "vitest";
import { RpcCorrelator, RpcCommandError, promptDisposition } from "./rpc-correlator.ts";

describe("RpcCorrelator", () => {
  it("correlates command ids and resolves the matching response", async () => {
    const sent: unknown[] = [];
    const rpc = new RpcCorrelator((line) => sent.push(JSON.parse(line)), 5_000);
    const pending = rpc.command("get_state");
    expect(sent).toEqual([{ id: "req-1", type: "get_state" }]);
    expect(rpc.onRecord({ type: "agent_start" })).toBe(false);
    expect(rpc.onRecord({
      type: "response", command: "get_state", success: true, id: "req-1",
      data: { sessionFile: "/session/2026-11-21T15-31-18-187Z_probe-run.jsonl", sessionId: "probe-run" },
    })).toBe(true);
    const response = await pending;
    expect(response.data?.sessionFile).toBe("/session/2026-11-21T15-31-18-187Z_probe-run.jsonl");
  });

  it("rejects success:false responses", async () => {
    const rpc = new RpcCorrelator(() => {}, 5_000);
    const pending = rpc.command("prompt", { message: "hi" });
    rpc.onRecord({ type: "response", command: "prompt", success: false, id: "req-1", error: "Model not found" });
    await expect(pending).rejects.toThrow(/Model not found/);
  });

  it("times out an unanswered command", async () => {
    const rpc = new RpcCorrelator(() => {}, 30);
    await expect(rpc.command("get_state")).rejects.toThrow(/timed out after 30ms/);
  });

  it("refuses a second concurrent command", async () => {
    const rpc = new RpcCorrelator(() => {}, 30);
    void rpc.command("get_state");
    await expect(rpc.command("prompt")).rejects.toThrow(/already in flight/);
  });

  it("requires a positive timeout", () => {
    expect(() => new RpcCorrelator(() => {}, 0)).toThrow(/timeoutMs is required/);
  });

  it("ignores unrelated response ids", () => {
    const rpc = new RpcCorrelator(() => {}, 5_000);
    expect(rpc.onRecord({ type: "response", id: "req-99", success: true })).toBe(false);
  });
});

describe("RpcCommandError", () => {
  it("carries its name for diagnostics", () => {
    const error = new RpcCommandError("no");
    expect(error.name).toBe("RpcCommandError");
  });
});

describe("promptDisposition", () => {
  it("only 'started' begins a run", () => {
    expect(promptDisposition({ data: { disposition: "started" } })).toBe("started");
    expect(promptDisposition({ data: { disposition: "handled" } })).toBe("handled");
    expect(promptDisposition({ data: { disposition: "queued" } })).toBe("queued");
    expect(promptDisposition({})).toBeUndefined();
  });
});
