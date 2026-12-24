export interface RunInput {
    owner?: unknown;
    repo?: unknown;
    itemNumber?: unknown;
    prNumber?: unknown;
    command?: unknown;
    profile?: unknown;
    agentBranch?: unknown;
    defaultBranch?: unknown;
    reviewHeadSha?: unknown;
    [key: string]: unknown;
}
export declare function completionNudgePrompt(completionTool: string): string;
export declare function renderPrompt(input: RunInput | null | undefined): string;
