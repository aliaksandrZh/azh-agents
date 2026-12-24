export function completedTerminal(sessionId, runId, sessionFilePath, summary, facts) {
    return {
        id: `evt-${sessionId}-${runId}-terminal`,
        route: "completed",
        body: {
            eventId: `evt-${sessionId}-${runId}-terminal`,
            occurredAt: new Date().toISOString(),
            sessionId,
            ...(sessionFilePath ? { sessionFilePath } : {}),
            result: {
                summary,
                branch: facts.branch,
                commitSha: facts.commitSha,
            },
        },
    };
}
export function cancelledTerminal(sessionId, runId, reason, sessionFilePath = null) {
    return {
        id: `evt-${sessionId}-${runId}-cancelled`,
        route: "cancelled",
        body: {
            eventId: `evt-${sessionId}-${runId}-cancelled`,
            occurredAt: new Date().toISOString(),
            sessionId,
            ...(reason ? { reason } : {}),
            ...(sessionFilePath ? { sessionFilePath } : {}),
        },
    };
}
export function failureTerminal(sessionId, runId, code, message, sessionFilePath) {
    return {
        id: `evt-${sessionId}-${runId}-failed`,
        route: "failed",
        body: {
            eventId: `evt-${sessionId}-${runId}-failed`,
            occurredAt: new Date().toISOString(),
            sessionId,
            ...(sessionFilePath ? { sessionFilePath } : {}),
            error: { code, message },
        },
    };
}
