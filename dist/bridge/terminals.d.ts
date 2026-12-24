export interface GitFacts {
    branch: string | null;
    commitSha: string | null;
}
export interface GitFactsReader {
    read(workspace: string): GitFacts;
}
export interface TerminalBody {
    eventId: string;
    occurredAt: string;
    sessionId: string;
    sessionFilePath?: string;
    result?: {
        summary: string;
        branch: string | null;
        commitSha: string | null;
    };
    reason?: string;
    error?: {
        code: string;
        message: string;
    };
    [key: string]: unknown;
}
export interface TerminalEntry {
    id: string;
    route: "completed" | "failed" | "cancelled";
    body: TerminalBody;
}
export declare function completedTerminal(sessionId: string, runId: string, sessionFilePath: string | null, summary: string, facts: GitFacts): TerminalEntry;
export declare function cancelledTerminal(sessionId: string, runId: string, reason: string | null, sessionFilePath?: string | null): TerminalEntry;
export declare function failureTerminal(sessionId: string, runId: string, code: string, message: string, sessionFilePath: string | null): TerminalEntry;
