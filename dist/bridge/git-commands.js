import { execFileSync } from "node:child_process";
export const execGit = (args, options) => execFileSync("git", args, { encoding: "utf8", ...(options?.cwd ? { cwd: options.cwd } : {}) }).toString();
export function gitFacts(workspace, run = execGit) {
    const facts = { branch: null, commitSha: null };
    try {
        facts.branch = run(["-C", workspace, "rev-parse", "--abbrev-ref", "HEAD"]).trim();
    }
    catch {
        facts.branch = null;
    }
    try {
        facts.commitSha = run(["-C", workspace, "rev-parse", "HEAD"]).trim();
    }
    catch {
        facts.commitSha = null;
    }
    return facts;
}
