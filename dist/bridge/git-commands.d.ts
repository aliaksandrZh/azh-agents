import type { GitFacts } from "./terminals.ts";
export type GitRunner = (args: string[], options?: {
    cwd?: string;
}) => string;
export declare const execGit: GitRunner;
export declare function gitFacts(workspace: string, run?: GitRunner): GitFacts;
