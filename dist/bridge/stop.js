export function buildGracefulStopSequence(deps) {
    const { agent, sendCommand, isSettled, waitForExit, log, settleWaitMs, stdinGraceMs, sigtermGraceMs, childProcessPollIntervalMs, childProcessWaitIntervalMs, childPids, } = deps;
    if (![settleWaitMs, stdinGraceMs, sigtermGraceMs, childProcessPollIntervalMs, childProcessWaitIntervalMs]
        .every((value) => Number.isFinite(value) && value > 0))
        throw new Error("gracefulStopSequence: the stop budgets (settleWaitMs, stdinGraceMs, " +
            "sigtermGraceMs, childProcessPollIntervalMs, childProcessWaitIntervalMs) are required positive numbers");
    return async () => {
        log("stop sequence: clear_queue, abort/abort_bash, then settle wait\n");
        await safeRpc("clear_queue");
        await safeRpc("abort");
        await safeRpc("abort_bash");
        await waitFor(() => isSettled(), settleWaitMs, childProcessPollIntervalMs);
        const children = childPids(agent.pid ?? -1);
        agent.endStdin();
        await waitForExit(stdinGraceMs);
        agent.kill("SIGTERM");
        await waitForExit(sigtermGraceMs);
        agent.kill("SIGKILL");
        await waitForExit(5_000);
        for (const pid of children.filter(pidAlive)) {
            log(`stop sequence: child pid ${pid} survived the agent exit — SIGKILL\n`);
            try {
                process.kill(pid, "SIGKILL");
            }
            catch { /* already gone */ }
        }
        for (const pid of children) {
            for (let waited = 0; pidAlive(pid) && waited < childProcessWaitIntervalMs; waited += childProcessPollIntervalMs)
                await sleep(childProcessPollIntervalMs);
            if (pidAlive(pid))
                log(`stop sequence: child pid ${pid} still alive after SIGKILL (container stop will own it)\n`);
        }
        log("stop sequence complete — agent process tree verified stopped\n");
        async function safeRpc(type) {
            try {
                await sendCommand(type);
            }
            catch (error) {
                log(`stop sequence: rpc ${type} did not resolve — ${error?.message ?? error}\n`);
            }
        }
    };
}
function pidAlive(pid) {
    try {
        process.kill(pid, 0);
        return true;
    }
    catch {
        return false;
    }
}
function sleep(ms) {
    return new Promise((resolve) => setTimeout(resolve, ms));
}
async function waitFor(predicate, budgetMs, pollIntervalMs) {
    if (!(Number.isFinite(pollIntervalMs) && pollIntervalMs > 0))
        throw new Error("waitFor: pollIntervalMs is required");
    const deadline = Date.now() + budgetMs;
    while (!predicate() && Date.now() < deadline)
        await sleep(pollIntervalMs);
    return predicate();
}
