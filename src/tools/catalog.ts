export interface CatalogField {
  name: string;
  type: "string" | "number" | "string[]" | "object[]";
  required: boolean;
  fields?: CatalogField[];
}

export interface CatalogTool {
  carrier: "communication";
  kind: "escalation" | "completion" | "ack";
  description: string;
  fields: CatalogField[];
}

export interface ToolCatalog {
  tools: Record<string, CatalogTool>;
}

const tool = (kind: CatalogTool["kind"], description: string, fields: CatalogField[]): CatalogTool =>
  ({ carrier: "communication", kind, description, fields });

const escalation = (description: string): CatalogTool =>
  tool("escalation", description, [{ name: "commentUrl", type: "string", required: false }]);

const clarification = escalation(
  "Request missing information from the User: post the question yourself as an issue comment via `gh`, " +
  "then call this with the posted comment's URL as commentUrl — your comment is the user-visible question, " +
  "and the Orchestrator only parks the flow. The flow PARKS until a @bot /resume command resumes it as a NEW Run.",
);
const blocker = escalation(
  "Report a blocker you cannot resolve independently: cause, context and possible solutions. " +
  "Post the blocker comment yourself via `gh`, then call this with the posted comment's URL as commentUrl — " +
  "your comment is the user-visible report, and the Orchestrator only parks the flow. " +
  "The flow PARKS until an @bot /resume command resumes it as a NEW Run.",
);
const decision = escalation(
  "Escalate a decision that cannot be made without user input: issue, context and possible solutions. " +
  "Post the decision request yourself as an issue comment via `gh`, then call this with the posted " +
  "comment's URL as commentUrl — your comment is the user-visible request, and the Orchestrator only parks " +
  "the flow. The flow PARKS until an @bot /resume command resumes it as a NEW Run.",
);
const envIssue = escalation(
  "Report an environment or access problem blocking test execution: what happened and what is needed. " +
  "Post the report yourself as an issue comment via `gh`, then call this with the posted comment's URL as " +
  "commentUrl — your comment is the user-visible report, and the Orchestrator only parks the flow. " +
  "The flow PARKS until an @bot /resume command (after the User restores the environment) resumes it as a NEW Run.",
);

export const TOOLS_CATALOG: ToolCatalog = {
  tools: {
    request_clarification: clarification,
    report_blocker: blocker,
    request_decision: decision,
    report_env_issue: envIssue,
    report_pr_creation: tool("ack",
      "Report the Pull Request you created yourself: push the branch, create the PR with your own " +
      "description via `gh` (including `Closes #<issue>`), then report its URL. The Orchestrator validates " +
      "the URL against the workflow's repository and records the PR number as the workflow's head PR; when " +
      "the Run completes, the workflow delivers. This call writes nothing to GitHub — the PR already exists; " +
      "the URL is the signal.",
      [{ name: "prUrl", type: "string", required: true }]),
    report_progress: tool("ack",
      "Report where the work stands before a state transition: the Orchestrator sets the Status label on the " +
      "issue from the fixed vocabulary (grilling / writing-spec / implementing / verifying / delivered). The " +
      "status must be one of the vocabulary values — you never invent labels. Content the user should read is " +
      "an ordinary comment you post yourself via `gh` before the call.",
      [{ name: "status", type: "string", required: true }]),
    report_completion: tool("completion",
      "Explicit, parameterless signal that your work is done — the MANDATORY final call of every Run; a Run " +
      "that ends without it has failed. This call only marks the end; every fact you owe the user travels " +
      "through the specific tools or your own `gh` writes.",
      []),
  },
};

export const CATALOG: Readonly<Record<string, CatalogTool>> = Object.freeze(TOOLS_CATALOG.tools);

export const communicationTools = (): [string, CatalogTool][] =>
  Object.entries(CATALOG).filter(([, spec]) => spec.carrier === "communication");
