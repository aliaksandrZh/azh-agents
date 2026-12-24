import { describe, expect, it } from "vitest";
import { TOOLS, VOCABULARY, ESCALATION_TOOLS, isCommunicationTool, argumentValidator, jsonSchema, hint } from "./schemas.ts";

describe("the communication vocabulary", () => {
  it("is exactly the seven signal names of the T4 catalog", () => {
    expect([...VOCABULARY].sort()).toEqual([
      "report_completion", "report_progress", "request_clarification", "report_blocker",
      "request_decision", "report_env_issue", "report_pr_creation",
    ].sort());
    expect(ESCALATION_TOOLS.size).toBe(4);
  });

  it("classifies tools by the catalog carrier", () => {
    expect(isCommunicationTool("report_progress")).toBe(true);
    expect(isCommunicationTool("bash")).toBe(false);
    expect(isCommunicationTool("read_doc")).toBe(false);
  });
});

describe("jsonSchema", () => {
  it("derives the tools/list schema from the catalog spec", () => {
    const schema = jsonSchema(TOOLS.report_progress!);
    expect(schema).toEqual({
      type: "object",
      properties: { status: { type: "string" } },
      required: ["status"],
      additionalProperties: false,
    });
  });

  it("derives optional fields and arrays", () => {
    const schema = jsonSchema(TOOLS.request_clarification!) as { properties: Record<string, unknown>; required: string[] };
    expect(schema.properties.commentUrl).toEqual({ type: "string" });
    expect(schema.required).toEqual([]);
  });

  it("report_completion has an empty schema", () => {
    const schema = jsonSchema(TOOLS.report_completion!);
    expect(schema.properties).toEqual({});
    expect(schema.required).toEqual([]);
  });
});

describe("argumentValidator", () => {
  it("accepts a valid payload", () => {
    const validate = argumentValidator("report_progress", TOOLS.report_progress!);
    expect(validate({ status: "implementing" })).toEqual([]);
  });

  it("rejects unknown keys (strict object)", () => {
    const validate = argumentValidator("report_progress", TOOLS.report_progress!);
    const issues = validate({ status: "implementing", note: "n" });
    expect(issues).toHaveLength(1);
    expect(issues[0]!.path).toBe("note");
  });

  it("rejects a missing required field and a payload on a parameterless tool", () => {
    expect(argumentValidator("report_progress", TOOLS.report_progress!)({}).length).toBeGreaterThan(0);
    expect(argumentValidator("report_completion", TOOLS.report_completion!)({ summary: "sneaky" })).toHaveLength(1);
  });

  it("attaches the workspace guard only to the guarded delivery tools", () => {
    const guard = () => "workspace not ready";
    expect(argumentValidator("report_completion", TOOLS.report_completion!, guard)({})).toEqual([
      { path: "workspace", message: "workspace not ready" },
    ]);
    expect(argumentValidator("report_pr_creation", TOOLS.report_pr_creation!, guard)({ prUrl: "https://x" })).toEqual([
      { path: "workspace", message: "workspace not ready" },
    ]);
    expect(argumentValidator("report_progress", TOOLS.report_progress!, guard)({ status: "s" })).toEqual([]);
  });
});

describe("hint", () => {
  it("escalation tools park the flow until a user event resumes a NEW Run", () => {
    for (const name of ESCALATION_TOOLS) {
      const text = hint(name, TOOLS[name]!.kind);
      expect(text).toMatch(/NEW Run/);
      expect(text).toMatch(/report_completion/);
    }
  });

  it("report_completion says the run can settle", () => {
    expect(hint("report_completion", TOOLS.report_completion!.kind)).toMatch(/run can settle/);
  });

  it("ack tools acknowledge the signal-only call", () => {
    expect(hint("report_progress", TOOLS.report_progress!.kind)).toMatch(/signal only/);
    expect(hint("report_pr_creation", TOOLS.report_pr_creation!.kind)).toMatch(/writes nothing to GitHub/);
  });
});
