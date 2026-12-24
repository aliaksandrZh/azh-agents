import { z } from "zod";
import { communicationTools, type CatalogField, type CatalogTool } from "../tools/catalog.ts";

export const TOOLS: Readonly<Record<string, CatalogTool & { name: string }>> = Object.freeze(
  Object.fromEntries(communicationTools().map(([name, spec]) => [name, { ...spec, name }])),
);

export const VOCABULARY: ReadonlySet<string> = Object.freeze(new Set(Object.keys(TOOLS)));

export const ESCALATION_TOOLS: ReadonlySet<string> = Object.freeze(
  new Set(communicationTools().filter(([, spec]) => spec.kind === "escalation").map(([name]) => name)),
);

export const isCommunicationTool = (name: string): boolean => name in TOOLS;

const SCALARS = {
  string: z.string(),
  number: z.number(),
} as const;

function zodField(field: CatalogField): z.ZodTypeAny {
  if (field.type === "string[]") return z.array(z.string());
  if (field.type === "object[]") {
    const shape: Record<string, z.ZodTypeAny> = {};
    for (const sub of field.fields ?? []) shape[sub.name] = zodField(sub);
    const item = z.strictObject(shape);
    return field.required ? z.array(item) : z.array(item).optional();
  }
  const scalar = SCALARS[field.type];
  return field.required ? scalar : scalar.optional();
}

/** The delivery tools whose validity additionally depends on workspace git state — the
 * argument-free guard refinement attaches to these only. */
const GUARDED_TOOLS: ReadonlySet<string> = Object.freeze(new Set(["report_completion", "report_pr_creation"]));

export function zodSchema(
  toolSpec: CatalogTool & { name?: string },
  guard?: () => string | null,
): z.ZodTypeAny {
  const shape: Record<string, z.ZodTypeAny> = {};
  for (const field of toolSpec.fields) shape[field.name] = zodField(field);
  const base = z.strictObject(shape);
  if (guard && GUARDED_TOOLS.has(toolSpec.name ?? "")) {
    return base.superRefine((_args, ctx) => {
      const problem = guard();
      if (problem) ctx.addIssue({ code: "custom", path: ["workspace"], message: problem });
    });
  }
  return base;
}

export interface JsonSchemaField {
  name: string;
  type: string;
  required: boolean;
}

export function jsonSchema(toolSpec: CatalogTool): {
  type: "object";
  properties: Record<string, unknown>;
  required: string[];
  additionalProperties: false;
} {
  const properties: Record<string, unknown> = {};
  const required: string[] = [];
  for (const field of toolSpec.fields) {
    if (field.type === "string[]") {
      properties[field.name] = { type: "array", items: { type: "string" } };
    } else if (field.type === "object[]") {
      const itemProps: Record<string, unknown> = {};
      const itemRequired: string[] = [];
      for (const sub of field.fields ?? []) {
        itemProps[sub.name] = { type: sub.type };
        if (sub.required) itemRequired.push(sub.name);
      }
      properties[field.name] = {
        type: "array",
        items: { type: "object", properties: itemProps, required: itemRequired, additionalProperties: false },
      };
    } else {
      properties[field.name] = { type: field.type };
    }
    if (field.required) required.push(field.name);
  }
  return { type: "object", properties, required, additionalProperties: false };
}

export function hint(name: string): string {
  const kind = TOOLS[name]!.kind;
  if (kind === "escalation")
    return (
      `Recorded: ${name}. The flow is PARKED until a user event resumes it as a NEW Run — ` +
      "you will get freshly assembled context then. You must still end THIS Run with report_completion."
    );
  if (kind === "completion")
    return "Recorded: report_completion. The run can settle.";
  return `Recorded: ${name}. This call is a signal only — it writes nothing to GitHub; the content the user reads is your own gh comment.`;
}
