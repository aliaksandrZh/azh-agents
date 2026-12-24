import type { AgentProcess, StopBudgets } from "./ports.ts";
export interface StopSequenceDeps extends StopBudgets {
    agent: AgentProcess;
    sendCommand: (type: string) => Promise<unknown>;
    isSettled: () => boolean;
    waitForExit: (ms: number) => Promise<boolean>;
    log: (line: string) => void;
    childPids: (ppid: number) => number[];
}
export declare function buildGracefulStopSequence(deps: StopSequenceDeps): () => Promise<void>;
