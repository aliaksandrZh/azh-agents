#!/usr/bin/env node
import { spawn } from "node:child_process";
import { chmodSync, copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { join } from "node:path";
import { EntryError, prepareWorkspace } from "./entry.js";
import { exportCredentialPointers } from "./credentials.js";
const MANIFEST_PATH = "/opt/pi-agent/profile/agent.json";
const PROFILE_DIR = process.env.PI_CODING_AGENT_DIR || "/opt/pi-agent/profile";
exportCredentialPointers(PROFILE_DIR, process.env, (line) => process.stderr.write(line));
function readCloneMode() {
    try {
        const manifest = JSON.parse(readFileSync(MANIFEST_PATH, "utf8"));
        return (typeof manifest.clone_mode === "string" && manifest.clone_mode ? manifest.clone_mode : "plain");
    }
    catch {
        return "plain";
    }
}
function readToken() {
    const tokenFile = process.env.GIT_CLONE_TOKEN_FILE;
    if (!tokenFile || !existsSync(tokenFile))
        return null;
    const token = readFileSync(tokenFile, "utf8").replace(/\r/g, "").split("\n")[0] ?? "";
    return token.length > 0 ? token : null;
}
const git = (args, options) => {
    try {
        return execFileSync("git", args, {
            encoding: "utf8",
            ...(options?.cwd ? { cwd: options.cwd } : {}),
            ...(options?.env ? { env: { ...process.env, ...options.env } } : {}),
        });
    }
    catch (error) {
        const status = error.status;
        throw new GitFailure(error.message, typeof status === "number" ? status : 1);
    }
};
class GitFailure extends Error {
    exitCode;
    constructor(message, exitCode) {
        super(message);
        this.exitCode = exitCode;
        this.name = "GitFailure";
    }
}
function isWorkspaceEmpty() {
    try {
        return readdirSync("/workspace").length === 0;
    }
    catch {
        return true;
    }
}
function writeReviewDiff(diff) {
    mkdirSync("/workspace/.review", { recursive: true });
    writeFileSync("/workspace/.review/diff.patch", diff);
}
function makeReadOnly(root) {
    for (const name of readdirSync(root)) {
        if (name.startsWith("."))
            continue;
        chmodForce(join(root, name));
    }
    const gitDir = join(root, ".git");
    if (existsSync(gitDir))
        chmodForce(gitDir);
}
function chmodForce(path) {
    try {
        const mode = statSync(path).mode;
        chmodSync(path, mode & ~0o222);
    }
    catch { /* best effort read-only enforcement */ }
    if (!statSync(path).isDirectory())
        return;
    for (const name of readdirSync(path)) {
        chmodForce(join(path, name));
    }
}
function main() {
    const cloneMode = readCloneMode();
    if (!["none", "plain", "branch-continue", "pinned-review"].includes(cloneMode)) {
        process.stderr.write(`agent-entry: unknown clone_mode '${cloneMode}' in ${MANIFEST_PATH}\n`);
        process.exit(78);
    }
    if (existsSync("/run/secrets/auth.json") && !existsSync(join(PROFILE_DIR, "auth.json"))) {
        copyFileSync("/run/secrets/auth.json", join(PROFILE_DIR, "auth.json"));
    }
    const command = process.argv.slice(2);
    if (command.length === 0) {
        process.stderr.write("agent-entry: no command to run\n");
        process.exit(1);
    }
    try {
        prepareWorkspace({
            env: process.env,
            cloneMode,
            token: readToken(),
            workspace: "/workspace",
            git,
            isWorkspaceEmpty,
            writeReviewDiff,
            makeReadOnly,
            log: (line) => process.stdout.write(line),
        });
        execChild(command);
    }
    catch (error) {
        if (error instanceof EntryError) {
            process.stderr.write(`${error.message}\n`);
            process.exit(error.exitCode);
        }
        if (error instanceof GitFailure) {
            process.stderr.write(`agent-entry: git failed: ${error.message}\n`);
            process.exit(error.exitCode);
        }
        throw error;
    }
}
function execChild(command) {
    const child = spawn(command[0], command.slice(1), {
        stdio: "inherit",
        env: process.env,
    });
    child.on("exit", (code, signal) => {
        if (signal !== null)
            process.kill(process.pid, signal);
        else
            process.exit(code ?? 1);
    });
}
main();
