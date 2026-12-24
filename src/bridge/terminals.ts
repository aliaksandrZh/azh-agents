export interface GitFacts {
  branch: string | null;
  commitSha: string | null;
}

export interface GitFactsReader {
  read(workspace: string): GitFacts;
}

export interface TerminalBody {
  eventId: string;
  occurredAt: string;
  sessionId: string;
  sessionFilePath?: string;
  result?: {
    summary: string;
    branch: string | null;
    commitSha: string | null;
  };
  reason?: string;
  error?: { code: string; message: string };
  [key: string]: unknown;
}

export interface TerminalEntry {
  id: string;
  route: "completed" | "failed" | "cancelled";
  body: TerminalBody;
}

export function completedTerminal(
  sessionId: string,
  runId: string,
  sessionFilePath: string | null,
  summary: string,
  facts: GitFacts,
): TerminalEntry {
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

export function cancelledTerminal(
  sessionId: string,
  runId: string,
  reason: string | null,
  sessionFilePath: string | null = null,
): TerminalEntry {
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

export function failureTerminal(
  sessionId: string,
  runId: string,
  code: string,
  message: string,
  sessionFilePath: string | null,
): TerminalEntry {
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
