import { execFileSync } from "node:child_process";
import type { GitFacts } from "./terminals.ts";

export type GitRunner = (args: string[], options?: { cwd?: string }) => string;

export const execGit: GitRunner = (args, options) =>
  execFileSync("git", args, { encoding: "utf8", ...(options?.cwd ? { cwd: options.cwd } : {}) }).toString();

export function gitFacts(workspace: string, run: GitRunner = execGit): GitFacts {
  const facts: GitFacts = { branch: null, commitSha: null };
  try {
    facts.branch = run(["-C", workspace, "rev-parse", "--abbrev-ref", "HEAD"]).trim();
  } catch {
    facts.branch = null;
  }
  try {
    facts.commitSha = run(["-C", workspace, "rev-parse", "HEAD"]).trim();
  } catch {
    facts.commitSha = null;
  }
  return facts;
}
