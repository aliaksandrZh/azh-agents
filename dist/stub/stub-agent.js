import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { join } from "node:path";
const comm = (name) => `mcp__communication__${name}`;
const REPORT_PROGRESS = comm("report_progress");
const REPORT_PR_CREATION = comm("report_pr_creation");
const REPORT_BLOCKER = comm("report_blocker");
const REPORT_COMPLETION = comm("report_completion");
const CONTEXT_READ = "mcp__reference__read_doc";
export function runStubAgent(options) {
    const { sessionDir, sessionId, workspace, behavior, stayAlive, specApproval, out, err, env } = options;
    const sessionFile = join(sessionDir, `${sessionId}.jsonl`);
    mkdirSync(sessionDir, { recursive: true });
    const state = { eventSeq: 0, callSeq: 0, runInFlight: false };
    function emit(event) {
        appendFileSync(sessionFile, JSON.stringify(event) + "\n");
        out(JSON.stringify(event) + "\n");
    }
    function nextId() {
        state.eventSeq += 1;
        return `e${state.eventSeq}`;
    }
    function respond(id, command, data) {
        out(JSON.stringify({ id, type: "response", command, success: true, data }) + "\n");
    }
    function toolCall(toolName, args, { isError = false, progress = false } = {}) {
        const callId = `call-${++state.callSeq}`;
        emit({ id: nextId(), type: "tool_execution_start", toolCallId: callId, toolName,
            ...(args !== undefined ? { args } : {}) });
        if (progress)
            emit({ id: nextId(), type: "tool_execution_update", toolCallId: callId, toolName });
        emit({ id: nextId(), type: "tool_execution_end", toolCallId: callId, toolName,
            result: isError ? { error: `${toolName} rejected the payload` } : {}, isError, durationMs: 12 });
        return callId;
    }
    function say(text) {
        emit({ id: nextId(), type: "message_update", usage: {},
            assistantMessageEvent: { type: "text_delta", contentIndex: 0, delta: text } });
    }
    function settleWork() {
        if (!existsSync(join(workspace, ".git"))) {
            execFileSync("git", ["init", "-b", "agent/pipe-stub"], { cwd: workspace, stdio: "ignore" });
        }
        const artifactDir = join(workspace, "artifacts");
        mkdirSync(artifactDir, { recursive: true });
        writeFileSync(join(artifactDir, "summary.md"), "# Pipeline stub result\n\nThe stub agent completed the pipeline with the received prompt.\n");
        execFileSync("git", ["add", "."], { cwd: workspace, stdio: "ignore" });
        execFileSync("git", ["-c", "user.name=Stub Agent", "-c", "user.email=stub@invalid",
            "commit", "--allow-empty", "-m", "stub agent work"], { cwd: workspace, stdio: "ignore" });
    }
    function workerLoopRound() {
        let round = 0;
        try {
            round = readFileSync(sessionFile, "utf8").split("\n")
                .filter((line) => line.includes('"type":"agent_start"')).length - 1;
        }
        catch { /* fresh session file — round 1 */ }
        say(`azh-worker stub: round ${round + 1}.`);
        if (round === 0) {
            toolCall(REPORT_PROGRESS, { status: "grilling" }, { progress: true });
            toolCall(comm("request_clarification"), {
                commentUrl: `https://github.com/stub/fake/issues/1#issuecomment-${round + 1}`,
            });
            return;
        }
        if (round === 1) {
            toolCall(REPORT_PROGRESS, { status: "writing-spec" }, { progress: true });
            if (specApproval) {
                toolCall(comm("request_decision"), {
                    commentUrl: "https://github.com/stub/fake/issues/1#issuecomment-2",
                });
                return;
            }
        }
        else {
            say("the decision arrived (stub): implementing.");
        }
        toolCall(REPORT_PROGRESS, { status: "implementing" }, { progress: true });
        const cloneRepo = env.GIT_CLONE_REPO;
        if (cloneRepo) {
            toolCall(REPORT_PR_CREATION, {
                prUrl: `https://github.com/${cloneRepo}/pull/214`,
            });
        }
    }
    function answerPrompt() {
        state.runInFlight = true;
        if (behavior === "never_start") {
            return;
        }
        emit({ id: nextId(), type: "agent_start" });
        if (behavior === "fail") {
            emit({ id: nextId(), type: "error", code: "stub_forced_error", message: "stub forced failure" });
            process.exit(3);
        }
        emit({ id: nextId(), type: "turn_start", message: {}, toolResults: [] });
        if (behavior === "hang") {
            return;
        }
        if (behavior === "permission_denied") {
            say("Trying to report completion (stub).");
            const deniedCallId = "call-1";
            emit({ id: nextId(), type: "tool_execution_start", toolCallId: deniedCallId,
                toolName: REPORT_COMPLETION, args: {} });
            emit({ id: nextId(), type: "permission_denied", toolCallId: deniedCallId,
                toolName: REPORT_COMPLETION, reason: "not on the profile's permission allow-list" });
            emit({ id: nextId(), type: "tool_execution_end", toolCallId: deniedCallId,
                toolName: REPORT_COMPLETION, result: { error: "denied" }, isError: true, durationMs: 0 });
            emit({ id: nextId(), type: "turn_end", message: {}, toolResults: [] });
            settleWork();
            emit({ id: nextId(), type: "agent_settled", aborted: false });
            setTimeout(() => process.exit(0), 200);
            return;
        }
        if (behavior === "worker_loop") {
            workerLoopRound();
        }
        else {
            say("Analyzing the received prompt and working the result (stub).");
            toolCall("bash", { command: "git status --short" });
            toolCall(CONTEXT_READ, { path: "README.md" });
            if (behavior === "bad_payload") {
                toolCall(REPORT_PROGRESS, { note: "ship it" }, { isError: true });
                toolCall(REPORT_PROGRESS, { status: "implementing" }, { progress: true });
            }
            else {
                toolCall(REPORT_PROGRESS, { status: "implementing" }, { progress: true });
            }
            if (behavior === "escalate") {
                toolCall(REPORT_BLOCKER, {
                    commentUrl: "https://github.com/stub/fake/issues/1#issuecomment-3",
                });
            }
            else if (behavior !== "no_completion") {
                const cloneRepo = env.GIT_CLONE_REPO;
                if (cloneRepo) {
                    toolCall(REPORT_PR_CREATION, {
                        prUrl: `https://github.com/${cloneRepo}/pull/214`,
                    });
                }
            }
        }
        if (behavior !== "no_completion")
            toolCall(REPORT_COMPLETION, {});
        emit({ id: nextId(), type: "turn_end", message: {}, toolResults: [] });
        settleWork();
        emit({ id: nextId(), type: "agent_settled", aborted: false });
        if (stayAlive)
            process.stdin.on("end", () => process.exit(0));
        else
            setTimeout(() => process.exit(0), 200);
    }
    let buffer = "";
    process.stdin.setEncoding("utf8");
    process.stdin.on("data", (chunk) => {
        buffer += chunk;
        let boundary;
        while ((boundary = buffer.indexOf("\n")) >= 0) {
            const line = buffer.slice(0, boundary).trim();
            buffer = buffer.slice(boundary + 1);
            if (!line)
                continue;
            let rpc;
            try {
                rpc = JSON.parse(line);
            }
            catch {
                err(`pi-stub: invalid JSON line: ${line.slice(0, 120)}\n`);
                continue;
            }
            switch (rpc.type) {
                case "prompt":
                    if (typeof rpc.message === "string" && rpc.message.startsWith("/mcp")) {
                        respond(rpc.id, "prompt", { disposition: "handled" });
                        emit({
                            type: "extension_ui_request",
                            method: "notify",
                            notifyType: "info",
                            message: behavior === "mcp_failed"
                                ? "github: failed (direct)\n    Connection closed\n    boom: the stub mcp server died (exit 1)"
                                : "communication: connected (direct)",
                        });
                        return;
                    }
                    respond(rpc.id, "prompt", { disposition: "started" });
                    answerPrompt();
                    break;
                case "get_state":
                    respond(rpc.id, "get_state", {
                        sessionId,
                        sessionFile: sessionFile,
                        isStreaming: false,
                    });
                    break;
                default:
                    respond(rpc.id, rpc.type ?? "", {});
                    if (rpc.type === "abort" && state.runInFlight) {
                        state.runInFlight = false;
                        emit({ id: nextId(), type: "agent_settled", aborted: true });
                        setTimeout(() => process.exit(0), 100);
                    }
                    break;
            }
        }
    });
    process.stdin.on("end", () => process.exit(0));
}
