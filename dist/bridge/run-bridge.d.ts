import type { BridgeRunConfig, RunBridgeDeps } from "./ports.ts";
/**
 * The Runtime Bridge's orchestration: supervises the agent in RPC mode, maps its events to
 * RunEvents, spools every callback to the durable per-Run spool before sending, delivers to
 * the worker's `/events` endpoint and owns the completion mandate and the stop sequence.
 * All container-side effects arrive through the deps' ports; the function resolves with the
 * bridge's process exit code.
 */
export declare function runBridge(config: BridgeRunConfig, deps: RunBridgeDeps, stopRequested: Promise<string>): Promise<number>;
