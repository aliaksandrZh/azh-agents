import { describe, expect, it } from "vitest";
import { completionNudgePrompt, renderPrompt } from "./prompt.ts";

describe("completionNudgePrompt", () => {
  it("names the completion tool and the no-false-completion rule", () => {
    const message = completionNudgePrompt("report_completion");
    expect(message).toMatch(/report_completion/);
    expect(message).toMatch(/never\s+call it for work you did not finish/i);
  });
});

describe("renderPrompt", () => {
  it("renders only the pointers of the run input (pointers v2)", () => {
    const prompt = renderPrompt({
      owner: "acme", repo: "widgets", itemNumber: 42, prNumber: 7,
      command: "fix the flaky test", profile: "coder",
      agentBranch: "agent/42", defaultBranch: "main", reviewHeadSha: "abc123",
    });
    expect(prompt).toMatch(/# Task/);
    expect(prompt).toMatch(/- Issue: acme\/widgets#42/);
    expect(prompt).toMatch(/- PR: #7/);
    expect(prompt).toMatch(/fix the flaky test/);
    expect(prompt).toMatch(/- Profile: coder/);
    expect(prompt).toMatch(/- Agent branch: agent\/42/);
    expect(prompt).toMatch(/- Default branch: main/);
    expect(prompt).toMatch(/- Review head SHA: abc123/);
    for (const dead of ["## ", "Work item body", "Conversation", "Submitted reviews", "Review threads",
      "Input artifacts", "Labels", "Title:", "Instructions", "Plan comment"])
      expect(prompt.includes(dead)).toBe(false);
  });

  it("skips pointers absent from the input and invents nothing", () => {
    const prompt = renderPrompt({
      owner: "acme", repo: "widgets", itemNumber: 1, command: "go", profile: "planner",
      defaultBranch: "main",
    });
    expect(prompt).toMatch(/- Issue: acme\/widgets#1/);
    expect(prompt).toMatch(/- Command:\n  go/);
    expect(prompt).toMatch(/- Profile: planner/);
    expect(prompt).toMatch(/- Default branch: main/);
    expect(prompt.includes("PR:")).toBe(false);
    expect(prompt.includes("Agent branch")).toBe(false);
    expect(prompt.includes("Review head")).toBe(false);
  });

  it("indents every line of a multi-line command", () => {
    const prompt = renderPrompt({ command: "line one\nline two" });
    expect(prompt).toContain("- Command:\n  line one\n  line two");
  });

  it("renders an empty pointers-only prompt for an empty input", () => {
    expect(renderPrompt({})).toBe("# Task");
  });
});
