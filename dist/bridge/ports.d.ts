import type { RoutePolicy } from "./route-policy.ts";
export type { RoutePolicy };
export interface SpoolEntry {
    id: string;
    route: string;
    body: {
        [key: string]: unknown;
    };
    path?: string;
}
export interface Spool {
    append(entry: {
        id: string;
        route: string;
        body: {
            [key: string]: unknown;
        };
    }): void;
    coalescingHeartbeats(heartbeatId: string): (beat: {
        occurredAt: string;
    }) => void;
    next(): Promise<SpoolEntry | null>;
    remove(entry: SpoolEntry): void;
    reject(entry: SpoolEntry, reason: string): void;
    count(): number;
}
export interface Logs {
    write(fileName: string, text: string): void;
}
export type BridgeLog = (line: string) => void;
export interface DeliveryResult {
    ok: boolean;
    status: number;
    retryable: boolean;
    detail: string;
}
export type CallbackPoster = (route: string, body: {
    [key: string]: unknown;
}) => Promise<DeliveryResult>;
export interface AgentProcess {
    readonly pid: number | undefined;
    writeStdin(line: string): void;
    endStdin(): void;
    kill(signal: NodeJS.Signals): void;
    onStdoutLine(callback: (line: string) => void): void;
    onStderr(callback: (chunk: string) => void): void;
    onError(callback: (error: Error) => void): void;
    readonly exit: Promise<number>;
}
export interface AgentSpawner {
    spawn(args: string[]): AgentProcess;
}
export interface StopBudgets {
    settleWaitMs: number;
    stdinGraceMs: number;
    sigtermGraceMs: number;
    childProcessPollIntervalMs: number;
    childProcessWaitIntervalMs: number;
}
export interface RunBridgeDeps {
    spool: Spool;
    logs: Logs;
    log: BridgeLog;
    echo: (line: string) => void;
    post: CallbackPoster;
    spawnAgent: AgentSpawner;
    terminalDelivered: () => boolean;
    readInput: () => unknown;
    gitFacts: (workspace: string) => GitFactsLike;
    childPids: (ppid: number) => number[];
}
export interface GitFactsLike {
    branch: string | null;
    commitSha: string | null;
}
export interface BridgeTimings {
    httpDeliveryTimeoutMs: number;
    backoffs: number[];
    terminalRetrySeconds: number;
    emptySpoolPollMs: number;
    rpcCommandTimeoutMs: number;
    maxLogBytes: number;
    mcpProbeTimeoutMs: number;
    heartbeatSeconds: number;
    eventCadenceSeconds: number;
    completionNudges: number;
    stop: StopBudgets;
}
export interface BridgeRunConfig {
    runId: string;
    sessionId: string;
    baseUrl: string;
    runToken: string;
    inputFile: string;
    workspace: string;
    sessionDir: string;
    logsDir: string;
    spoolDir: string;
    agentBin: string;
    agentArgs: string[];
    timings: BridgeTimings;
    routePolicy: RoutePolicy;
}
