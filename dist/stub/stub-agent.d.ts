export type StubBehavior = "succeed" | "no_completion" | "escalate" | "bad_payload" | "fail" | "hang" | "never_start" | "permission_denied" | "mcp_failed" | "worker_loop";
export interface StubOptions {
    sessionDir: string;
    sessionId: string;
    workspace: string;
    behavior: StubBehavior;
    stayAlive: boolean;
    specApproval: boolean;
    out: (line: string) => void;
    err: (line: string) => void;
    env: NodeJS.ProcessEnv;
}
export declare function runStubAgent(options: StubOptions): void;
