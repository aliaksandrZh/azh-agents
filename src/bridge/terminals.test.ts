import { describe, expect, it } from "vitest";
import { completedTerminal, cancelledTerminal, failureTerminal } from "./terminals.ts";
import { gitFacts, execGit } from "./git-commands.ts";

const fakeGit = (branch: string, sha: string) => (args: string[]) => {
  if (args.includes("--abbrev-ref")) return branch;
  return sha;
};

describe("completedTerminal", () => {
  it("carries summary, git facts and session path — never artifacts or outcome", () => {
    const terminal = completedTerminal("sess-run-1", "1", "/session/run-1.jsonl", "s",
      { branch: "agent/pipe-stub", commitSha: "0123456789abcdef0123456789abcdef01234567" });
    expect(terminal.route).toBe("completed");
    expect(terminal.id).toBe("evt-sess-run-1-1-terminal");
    expect(terminal.body.eventId).toBe("evt-sess-run-1-1-terminal");
    expect(terminal.body.sessionId).toBe("sess-run-1");
    expect(terminal.body.sessionFilePath).toBe("/session/run-1.jsonl");
    expect(terminal.body.result?.summary).toBe("s");
    expect(terminal.body.result?.branch).toBe("agent/pipe-stub");
    expect("artifacts" in (terminal.body.result ?? {})).toBe(false);
    expect("outcome" in terminal.body).toBe(false);
  });

  it("two runs of ONE continued session get different terminal ids — the dedup must not swallow them", () => {
    const first = completedTerminal("sess-run-1", "1", null, "s",
      { branch: null, commitSha: null });
    const laterRun = completedTerminal("sess-run-1", "2", null, "s", { branch: null, commitSha: null });
    expect(laterRun.body.eventId).not.toBe(first.body.eventId);
  });

  it("omits a null session path", () => {
    const bare = completedTerminal("sess-run-2", "2", null, "run completed", { branch: null, commitSha: null });
    expect(bare.body.sessionFilePath).toBeUndefined();
    expect(bare.body.result?.summary).toBe("run completed");
  });
});

describe("cancelledTerminal", () => {
  it("deterministic id, reason and session path carried", () => {
    const entry = cancelledTerminal("sess-run-7", "7", "stop_requested", "/session/run-7.jsonl");
    expect(entry.id).toBe("evt-sess-run-7-7-cancelled");
    expect(entry.route).toBe("cancelled");
    expect(entry.body.eventId).toBe("evt-sess-run-7-7-cancelled");
    expect(entry.body.sessionId).toBe("sess-run-7");
    expect(entry.body.reason).toBe("stop_requested");
    expect(entry.body.sessionFilePath).toBe("/session/run-7.jsonl");
  });

  it("the session path and reason are absent when the handshake never discovered one", () => {
    const bare = cancelledTerminal("sess-run-8", "8", null);
    expect(bare.body.sessionFilePath).toBeUndefined();
    expect(bare.body.reason).toBeUndefined();
  });
});

describe("failureTerminal", () => {
  it("carries the scoped id, the code and the message", () => {
    const entry = failureTerminal("sess-run-9", "9", "outcome_missing", "no completion", "/s.jsonl");
    expect(entry.route).toBe("failed");
    expect(entry.id).toBe("evt-sess-run-9-9-failed");
    expect(entry.body.error).toEqual({ code: "outcome_missing", message: "no completion" });
    expect(entry.body.sessionFilePath).toBe("/s.jsonl");
  });
});

describe("gitFacts", () => {
  it("reads branch and commit sha through the runner", () => {
    const facts = gitFacts("/workspace", fakeGit("agent/x", "abc123"));
    expect(facts).toEqual({ branch: "agent/x", commitSha: "abc123" });
  });

  it("nulls each fact the runner cannot answer", () => {
    const failing = (): string => { throw new Error("no git"); };
    const facts = gitFacts("/workspace", failing);
    expect(facts).toEqual({ branch: null, commitSha: null });
  });

  it("execGit runs a real git command", () => {
    const version = execGit(["--version"]);
    expect(version).toMatch(/git version/);
  });
});
