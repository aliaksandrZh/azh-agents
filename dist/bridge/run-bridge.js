import { EventMapper, isSuccessfulToolEnd, normalizeToolName } from "./event-mapper.js";
import { RpcCorrelator, promptDisposition } from "./rpc-correlator.js";
import { completionNudgePrompt, renderPrompt } from "./prompt.js";
import { completedTerminal, cancelledTerminal, failureTerminal } from "./terminals.js";
import { buildGracefulStopSequence } from "./stop.js";
const COMPLETION_TOOL = "report_completion";
const TERMINAL_ROUTES = ["completed", "failed", "cancelled"];
class ParkedError extends Error {
    constructor() {
        super("a spooled entry was parked as permanently rejected");
        this.name = "ParkedError";
    }
}
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
/**
 * The Runtime Bridge's orchestration: supervises the agent in RPC mode, maps its events to
 * RunEvents, spools every callback to the durable per-Run spool before sending, delivers to
 * the worker's `/events` endpoint and owns the completion mandate and the stop sequence.
 * All container-side effects arrive through the deps' ports; the function resolves with the
 * bridge's process exit code.
 */
export async function runBridge(config, deps, stopRequested) {
    const { runId, sessionId, runToken, inputFile, workspace, sessionDir, agentBin, agentArgs, timings, routePolicy } = config;
    const { spool, logs, log, echo, post, spawnAgent, terminalDelivered, readInput, gitFacts, childPids } = deps;
    const { backoffs, terminalRetrySeconds, emptySpoolPollMs, rpcCommandTimeoutMs, mcpProbeTimeoutMs, heartbeatSeconds, eventCadenceSeconds, completionNudges, stop: stopBudgets, } = timings;
    if (terminalDelivered()) {
        log("terminal already delivered in an earlier bridge lifetime — nothing to do\n");
        return 0;
    }
    const completedToolNames = new Set();
    const toolNameByCallId = new Map();
    let lastAssistantText = null;
    let sessionFilePath = null;
    let mcpProbe = null;
    let settled = false;
    let resolveSettle = null;
    let agentExited = false;
    let agentExitCode = null;
    let stopSignal = null;
    let stopSequenceStarted = false;
    let cancelledPosted = false;
    let promptStageRelease = () => { };
    const promptStageDone = new Promise((resolve) => { promptStageRelease = resolve; });
    let stopExitResolve = () => { };
    const stopFinished = new Promise((resolve) => { stopExitResolve = resolve; });
    let parkedExitResolve = () => { };
    const parkedFinished = new Promise((resolve) => { parkedExitResolve = resolve; });
    function terminalEntry(code, message) {
        return failureTerminal(sessionId, runId, code, message, sessionFilePath);
    }
    async function finishWait() {
        for (let waited = 0; !terminalDelivered(); waited += 1000) {
            if (waited % 60_000 === 0 && waited > 0)
                log(`still waiting for terminal acknowledgement (${waited / 1000}s)\n`);
            await sleep(1000);
        }
        log("terminal persisted by the run worker — bridge done\n");
        return 0;
    }
    async function spoolFailure(code, message) {
        log(`terminal failure (${code}): ${message}\n`);
        spool.append(terminalEntry(code, message));
        return await finishWait();
    }
    function terminalRejected(result) {
        try {
            const parsed = JSON.parse(result.detail);
            return terminalEntry(parsed.code ?? "runtime_failure", `runtime API rejected the terminal callback: ${result.detail}`);
        }
        catch {
            return terminalEntry("runtime_failure", `runtime API rejected the terminal callback (${result.status})`);
        }
    }
    async function deliverNext() {
        const entry = await spool.next();
        if (!entry)
            return null;
        if (entry.route === "events" && !routePolicy.forwardEvents.has(entry.body?.type ?? "")) {
            spool.remove(entry);
            return true;
        }
        const unbounded = TERMINAL_ROUTES.includes(entry.route);
        for (let attempt = 0;; attempt++) {
            const result = await post(entry.route, { sessionId, ...entry.body });
            if (result.ok) {
                spool.remove(entry);
                return true;
            }
            if (entry.route === "cancelled" && (result.status === 409 || result.status === 403)) {
                log(`terminal cancelled refused (already terminal: ${result.detail}) — accepted\n`);
                spool.remove(entry);
                return true;
            }
            if (!result.retryable) {
                if (entry.route === "completed") {
                    spool.remove(entry);
                    spool.append(terminalRejected(result));
                    return true;
                }
                spool.reject(entry, `permanent rejection ${result.status}: ${result.detail}`);
                log(`entry ${entry.id} parked as rejected — operator follow-up required\n`);
                throw new ParkedError();
            }
            const wait = unbounded ? terminalRetrySeconds : backoffs[Math.min(attempt, backoffs.length - 1)];
            log(`retrying entry ${entry.id} in ${wait}s (${result.detail})\n`);
            await sleep(wait * 1000);
        }
    }
    async function senderLoop() {
        try {
            for (;;) {
                const worked = await deliverNext();
                if (worked === null)
                    await sleep(emptySpoolPollMs);
            }
        }
        catch (error) {
            if (error instanceof ParkedError) {
                parkedExitResolve(5);
                return;
            }
            log(`sender loop crashed: ${error?.stack ?? error}\n`);
            parkedExitResolve(4);
        }
    }
    async function pullInput() {
        for (let attempt = 0; attempt < 30; attempt++) {
            try {
                return readInput();
            }
            catch (error) {
                log(`input read failed: ${error?.message ?? error}\n`);
            }
            await sleep(1_000);
        }
        throw new Error("input read retries exhausted");
    }
    function echoRunEvent(body) {
        const payload = body.payload ?? {};
        let detail = "";
        if (typeof payload.toolName === "string")
            detail = ` ${payload.toolName}`;
        if (body.type === "assistant_output" && typeof payload.text === "string") {
            const flat = payload.text.replace(/\s+/g, " ");
            detail = ` ${flat.slice(0, 160)}${flat.length > 160 ? "…" : ""}`;
        }
        echo(`agent: ${body.type}${detail}\n`);
    }
    async function mainFlow() {
        void senderLoop();
        let input;
        try {
            input = await pullInput();
        }
        catch (error) {
            log(`bridge: ${error.message}\n`);
            return 4;
        }
        const prompt = routePolicy.initialPrompt
            ? `${routePolicy.initialPrompt}\n\n${renderPrompt(input)}`
            : renderPrompt(input);
        const mapper = new EventMapper(handleEvent, eventCadenceSeconds);
        function handleEvent(entry) {
            const { type, payload } = entry.body;
            if (type === "tool_started" && typeof payload.toolCallId === "string")
                toolNameByCallId.set(payload.toolCallId, typeof payload.toolName === "string" ? payload.toolName : "");
            if (type === "tool_completed" && isSuccessfulToolEnd(payload)) {
                const observed = typeof payload.toolName === "string"
                    ? payload.toolName
                    : toolNameByCallId.get(payload.toolCallId);
                const normalized = normalizeToolName(observed);
                if (typeof normalized === "string")
                    completedToolNames.add(normalized);
            }
            if (type === "tool_completed" && isSuccessfulToolEnd(payload)
                && typeof payload.toolCallId === "string"
                && !mapper.deniedToolCallIds.has(payload.toolCallId)) {
                const normalized = normalizeToolName(payload.toolName ?? toolNameByCallId.get(payload.toolCallId));
                if (normalized && routePolicy.routeTools.has(normalized) && normalized !== COMPLETION_TOOL) {
                    const eventId = `${runId}-tool-${payload.toolCallId}`;
                    spool.append({
                        id: eventId,
                        route: "tool",
                        body: {
                            eventId,
                            occurredAt: new Date().toISOString(),
                            toolName: normalized,
                            args: mapper.argsByCallId.get(payload.toolCallId) ?? {},
                        },
                    });
                }
            }
            if (type === "assistant_output" && typeof payload.text === "string")
                lastAssistantText = payload.text;
            echoRunEvent(entry.body);
            if (!routePolicy.forwardEvents.has(type))
                return;
            spool.append(entry);
        }
        const agent = spawnAgent.spawn([
            ...agentArgs,
            "--session-dir", sessionDir,
            "--session-id", sessionId,
        ]);
        const correlator = new RpcCorrelator((line) => agent.writeStdin(line + "\n"), rpcCommandTimeoutMs);
        agent.onError((error) => log(`agent spawn error: ${error.message}\n`));
        const onAgentExit = agent.exit.then((code) => {
            agentExited = true;
            agentExitCode = code;
            log(`agent exited code ${code} signal null\n`);
            return code;
        });
        agent.onStdoutLine((line) => {
            if (line.length === 0)
                return;
            logs.write("stdout.log", line + "\n");
            let record;
            try {
                record = JSON.parse(line);
            }
            catch {
                record = null;
            }
            if (correlator.onRecord(record))
                return;
            if (mcpProbe && isMcpStatusNotify(record)) {
                mcpProbe.lines.push(getMcpStatusMessage(record));
                for (const wake of mcpProbe.waiters.splice(0))
                    wake();
            }
            if (mapper.onLine(line) && mapper.settled && !settled) {
                settled = true;
                if (resolveSettle) {
                    resolveSettle();
                    resolveSettle = null;
                }
            }
        });
        agent.onStderr((chunk) => {
            logs.write("stderr.log", chunk);
            process.stderr.write(chunk);
        });
        const beats = spool.coalescingHeartbeats(`hb-${runId}-${Date.now()}`);
        const heartbeatTimer = setInterval(() => {
            if (!settled)
                beats({ occurredAt: new Date().toISOString() });
        }, heartbeatSeconds * 1000);
        const flushTimer = setInterval(() => mapper.flushAggregated(), eventCadenceSeconds * 1000);
        stopRequested.then((reason) => {
            if (stopSignal || stopSequenceStarted)
                return;
            stopSignal = { reason };
            log(`stop signal observed (${reason})\n`);
            startStopSequence();
        });
        function startStopSequence() {
            if (stopSequenceStarted)
                return;
            stopSequenceStarted = true;
            void (async () => {
                await promptStageDone;
                const stop = buildGracefulStopSequence({
                    agent,
                    sendCommand: (type) => correlator.command(type),
                    isSettled: () => settled,
                    waitForExit: (ms) => Promise.race([onAgentExit.then(() => true), sleep(ms).then(() => false)]),
                    log,
                    childPids,
                    ...stopBudgets,
                });
                await stop();
                return await finishCancelled();
            })().then((code) => stopExitResolve(code)).catch((error) => {
                log(`stop path crashed: ${error?.stack ?? error}\n`);
                stopExitResolve(4);
            });
        }
        async function finishCancelled() {
            if (!cancelledPosted) {
                cancelledPosted = true;
                clearInterval(heartbeatTimer);
                clearInterval(flushTimer);
                mapper.flushAggregated();
                spool.append(cancelledTerminal(sessionId, runId, stopSignal?.reason ?? "stop_requested", sessionFilePath));
            }
            return await finishWait();
        }
        try {
            const state = await Promise.race([
                correlator.command("get_state"),
                onAgentExit.then((code) => {
                    throw new Error(`agent exited before the launch handshake (code ${code})`);
                }),
            ]);
            sessionFilePath = typeof state.data?.sessionFile === "string" ? state.data.sessionFile : null;
            log(`pi session file: ${sessionFilePath ?? "not reported by the agent"}\n`);
            if (stopSignal) {
                promptStageRelease();
                startStopSequence();
                return await stopFinished;
            }
            mcpProbe = { lines: [], waiters: [] };
            let probeDisposition;
            try {
                const probeResponse = await Promise.race([
                    correlator.command("prompt", { message: "/mcp" }),
                    onAgentExit.then((code) => {
                        throw new Error(`agent exited during the MCP status probe (code ${code})`);
                    }),
                ]);
                probeDisposition = promptDisposition(probeResponse);
                if (mcpProbe.lines.length === 0) {
                    await Promise.race([
                        new Promise((resolve) => { mcpProbe.waiters.push(resolve); }),
                        sleep(mcpProbeTimeoutMs),
                    ]);
                }
            }
            catch (error) {
                mcpProbe = null;
                promptStageRelease();
                if (stopSignal) {
                    startStopSequence();
                    return await stopFinished;
                }
                agent.kill("SIGTERM");
                return await spoolFailure("runtime_failure", `MCP status probe failed — ${error.message}`);
            }
            const mcpStatus = mcpProbe.lines.join("\n").trim();
            mcpProbe = null;
            if (mcpStatus)
                log(`MCP status (pi /mcp):\n${mcpStatus}\n`);
            if (probeDisposition === "handled" && /: failed\b/m.test(mcpStatus)) {
                promptStageRelease();
                agent.kill("SIGTERM");
                return await spoolFailure("mcp_unavailable", `the agent's MCP servers failed to start — pi /mcp reports:\n${mcpStatus}`);
            }
            const promptResponse = await Promise.race([
                correlator.command("prompt", { message: prompt }),
                onAgentExit.then((code) => {
                    throw new Error(`agent exited during prompt acceptance (code ${code})`);
                }),
            ]);
            promptStageRelease();
            const disposition = promptDisposition(promptResponse);
            if (disposition !== "started") {
                agent.kill("SIGTERM");
                if (stopSignal)
                    return await finishCancelled();
                return await spoolFailure("runtime_failure", `the task prompt did not start a run (disposition ${JSON.stringify(disposition)})`);
            }
        }
        catch (error) {
            promptStageRelease();
            if (stopSignal) {
                startStopSequence();
                return await stopFinished;
            }
            agent.kill("SIGTERM");
            return await spoolFailure("runtime_failure", `agent launch failed — ${error.message}`);
        }
        const failNow = (code, message) => {
            clearInterval(heartbeatTimer);
            clearInterval(flushTimer);
            mapper.flushAggregated();
            return spoolFailure(code, message);
        };
        const settleWait = () => new Promise((resolve) => {
            resolveSettle = resolve;
            if (settled && !confirmed)
                resolve();
        });
        let nudgesLeft = completionNudges;
        let confirmed = false;
        for (;;) {
            await Promise.race([settleWait(), onAgentExit]);
            if (stopSignal)
                break;
            if (!settled)
                break;
            if (completedToolNames.has(COMPLETION_TOOL)) {
                confirmed = true;
                break;
            }
            if (mapper.deniedToolNames.has(COMPLETION_TOOL))
                return await failNow("required_permission_denied", `the completion tool was denied by the run's permission policy: ${COMPLETION_TOOL}`);
            if (agentExited || nudgesLeft <= 0)
                return await failNow("outcome_missing", `the completion tool was never confirmed: ${COMPLETION_TOOL} — the work is not reported done`);
            nudgesLeft -= 1;
            log(`completion tool missing (${COMPLETION_TOOL}) — nudging the agent (${nudgesLeft} nudge(s) left)\n`);
            settled = false;
            mapper.settled = false;
            mapper.flushAggregated();
            try {
                await Promise.race([
                    correlator.command("prompt", { message: completionNudgePrompt(COMPLETION_TOOL) }),
                    onAgentExit.then((code) => {
                        throw new Error(`agent exited during nudge acceptance (code ${code})`);
                    }),
                ]);
            }
            catch (error) {
                return await failNow("runtime_failure", `completion nudge failed — ${error.message}`);
            }
        }
        clearInterval(heartbeatTimer);
        clearInterval(flushTimer);
        mapper.flushAggregated();
        if (stopSignal)
            return await finishCancelled();
        if (!confirmed || !settled) {
            return await spoolFailure("runtime_failure", `agent process exited (code ${agentExitCode}) without settling — reported by the Runtime Bridge`);
        }
        const summary = (lastAssistantText ?? "").trim() || "run completed";
        if (!agentExited) {
            agent.endStdin();
            const exited = await Promise.race([onAgentExit.then(() => true), sleep(30_000).then(() => false)]);
            if (!exited) {
                log("agent did not exit 30s after the result collection — SIGTERM, then SIGKILL\n");
                agent.kill("SIGTERM");
                const killed = await Promise.race([onAgentExit.then(() => true), sleep(5_000).then(() => false)]);
                if (!killed)
                    agent.kill("SIGKILL");
            }
            await onAgentExit;
        }
        log(`agent lifecycle done (exit ${agentExitCode}, completion confirmed)\n`);
        if (agentExitCode !== 0) {
            return await spoolFailure("runtime_failure", `agent process exited (code ${agentExitCode}) after settling — reported by the Runtime Bridge`);
        }
        spool.append(completedTerminal(sessionId, runId, sessionFilePath, summary, gitFacts(workspace)));
        return await finishWait();
    }
    function isMcpStatusNotify(record) {
        const r = record;
        return r?.type === "extension_ui_request" && r.method === "notify" && typeof r.message === "string";
    }
    function getMcpStatusMessage(record) {
        const r = record;
        return typeof r.message === "string" ? r.message : undefined;
    }
    return await Promise.race([
        mainFlow().catch((error) => {
            log(`bridge crashed: ${error?.stack ?? error}\n`);
            return 4;
        }),
        stopFinished,
        parkedFinished,
    ]);
}
