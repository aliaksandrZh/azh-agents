import { describe, expect, it } from "vitest";
import { TOOLS, VOCABULARY, ESCALATION_TOOLS, isCommunicationTool, zodSchema, jsonSchema, hint } from "./schemas.ts";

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

describe("zodSchema", () => {
  it("accepts a valid payload", () => {
    const schema = zodSchema(TOOLS.report_progress!);
    expect(schema.safeParse({ status: "implementing" }).success).toBe(true);
  });

  it("rejects unknown keys (strict object)", () => {
    const schema = zodSchema(TOOLS.report_progress!);
    const parsed = schema.safeParse({ status: "implementing", note: "n" });
    expect(parsed.success).toBe(false);
  });

  it("rejects a missing required field and a payload on a parameterless tool", () => {
    expect(zodSchema(TOOLS.report_progress!).safeParse({}).success).toBe(false);
    expect(zodSchema(TOOLS.report_completion!).safeParse({ summary: "sneaky" }).success).toBe(false);
  });

  it("attaches the workspace guard only to the guarded delivery tools", () => {
    const guard = () => "workspace not ready";
    expect(zodSchema(TOOLS.report_completion!, guard).safeParse({}).success).toBe(false);
    expect(zodSchema(TOOLS.report_pr_creation!, guard).safeParse({ prUrl: "https://x" }).success).toBe(false);
    expect(zodSchema(TOOLS.report_progress!, guard).safeParse({ status: "s" }).success).toBe(true);
  });
});

describe("hint", () => {
  it("escalation tools park the flow until a user event resumes a NEW Run", () => {
    for (const name of ESCALATION_TOOLS) {
      const text = hint(name);
      expect(text).toMatch(/NEW Run/);
      expect(text).toMatch(/report_completion/);
    }
  });

  it("report_completion says the run can settle", () => {
    expect(hint("report_completion")).toMatch(/run can settle/);
  });

  it("ack tools acknowledge the signal-only call", () => {
    expect(hint("report_progress")).toMatch(/signal only/);
    expect(hint("report_pr_creation")).toMatch(/writes nothing to GitHub/);
  });
});
