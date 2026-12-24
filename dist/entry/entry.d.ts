export declare const CLONE_MODES: readonly ["none", "plain", "branch-continue", "pinned-review"];
export type CloneMode = (typeof CLONE_MODES)[number];
export type GitRunner = (args: string[], options?: {
    cwd?: string;
    env?: Record<string, string>;
}) => string;
export declare class EntryError extends Error {
    readonly exitCode: number;
    constructor(message: string, exitCode: number);
}
export declare class UnknownCloneModeError extends EntryError {
    constructor(cloneMode: string, manifestPath: string);
}
export declare class WorkspaceReuseError extends EntryError {
    constructor();
}
export declare class ReviewSourceUnavailableError extends EntryError {
    constructor(detail: string);
}
export interface EntryDeps {
    env: NodeJS.ProcessEnv;
    cloneMode: CloneMode;
    token: string | null;
    workspace: string;
    git: GitRunner;
    isWorkspaceEmpty: () => boolean;
    writeReviewDiff: (diff: string) => void;
    makeReadOnly: (path: string) => void;
    log: (line: string) => void;
}
export type EntryPlan = {
    kind: "passthrough";
} | {
    kind: "prepared";
};
/**
 * The clone prelude "token → clone → scrub" policy, parameterized by the agent manifest's
 * clone_mode. The token lives ONLY in the host-managed secret file — never in env vars, git
 * config, or image layers. Fork code is untrusted: nothing from the checkout is executed.
 */
export declare function prepareWorkspace(deps: EntryDeps): EntryPlan;
