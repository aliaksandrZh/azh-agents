export interface RunInput {
  owner?: unknown;
  repo?: unknown;
  itemNumber?: unknown;
  prNumber?: unknown;
  command?: unknown;
  profile?: unknown;
  agentBranch?: unknown;
  defaultBranch?: unknown;
  reviewHeadSha?: unknown;
  [key: string]: unknown;
}

export function completionNudgePrompt(completionTool: string): string {
  return [
    "Your run cannot be completed yet: the completion call was not confirmed.",
    `Call the ${completionTool} tool ONCE right before finishing — it is the parameterless`,
    'machine-readable "work is done" signal every Run ends with. It publishes nothing; never',
    "call it for work you did not finish. If finishing is impossible, say so clearly in your",
    "final message.",
  ].join("\n");
}

export function renderPrompt(input: RunInput | null | undefined): string {
  const lines: string[] = ["# Task"];
  if (isPointer(input?.owner) && isPointer(input?.repo) && isPointer(input?.itemNumber))
    lines.push(`- Issue: ${input?.owner}/${input?.repo}#${input?.itemNumber}`);
  if (isPointer(input?.prNumber)) lines.push(`- PR: #${input?.prNumber}`);
  if (typeof input?.command === "string" && input.command.trim().length > 0) {
    lines.push("- Command:");
    lines.push(...indented(input.command));
  }
  if (input?.profile) lines.push(`- Profile: ${String(input.profile)}`);
  if (input?.agentBranch) lines.push(`- Agent branch: ${String(input.agentBranch)}`);
  if (input?.defaultBranch) lines.push(`- Default branch: ${String(input.defaultBranch)}`);
  if (input?.reviewHeadSha) lines.push(`- Review head SHA: ${String(input.reviewHeadSha)}`);
  return lines.join("\n");
}

function isPointer(value: unknown): boolean {
  if (typeof value === "string") return value.trim().length > 0;
  return typeof value === "number" && Number.isFinite(value);
}

function indented(text: string): string[] {
  return String(text).replace(/\r/g, "").split("\n").map((line) => `  ${line}`);
}
