import { communicationTools, type CatalogField, type CatalogTool, type ToolCatalog } from "../tools/catalog.ts";

export const TOOLS: Readonly<Record<string, CatalogTool & { name: string }>> = Object.freeze(
  Object.fromEntries(communicationTools().map(([name, spec]) => [name, { ...spec, name }])),
);

export const VOCABULARY: ReadonlySet<string> = Object.freeze(new Set(Object.keys(TOOLS)));

export const ESCALATION_TOOLS: ReadonlySet<string> = Object.freeze(
  new Set(communicationTools().filter(([, spec]) => spec.kind === "escalation").map(([name]) => name)),
);

export const isCommunicationTool = (name: string): boolean => name in TOOLS;

/** Tools from any catalog (default, merged or extension) that mark themselves escalation. */
export function escalationToolNames(catalog: ToolCatalog): ReadonlySet<string> {
  return new Set(Object.entries(catalog.tools).filter(([, spec]) => spec.kind === "escalation").map(([name]) => name));
}

/** The delivery tools whose validity additionally depends on workspace git state — the
 * argument-free guard refinement attaches to these only. */
const GUARDED_TOOLS: ReadonlySet<string> = Object.freeze(new Set(["report_completion", "report_pr_creation"]));

export interface ArgumentIssue {
  path: string;
  message: string;
}

/**
 * Validates MCP tool-call arguments directly against the catalog's field rows — the
 * catalog is the single source of the argument shape, so no separate schema language
 * is needed. Strict: unknown argument keys are rejected.
 */
export function validateArguments(toolSpec: CatalogTool, args: unknown): ArgumentIssue[] {
  const issues: ArgumentIssue[] = [];
  if (args === null || typeof args !== "object" || Array.isArray(args)) {
    return [{ path: "(arguments)", message: "must be an object" }];
  }
  const record = args as Record<string, unknown>;
  for (const field of toolSpec.fields) {
    if (record[field.name] === undefined) {
      if (field.required) issues.push({ path: field.name, message: "is required" });
      continue;
    }
    issues.push(...validateFieldValue(record[field.name], field, field.name));
  }
  for (const key of Object.keys(record)) {
    if (!toolSpec.fields.some((field) => field.name === key)) {
      issues.push({ path: key, message: "is not an accepted argument" });
    }
  }
  return issues;
}

function validateFieldValue(value: unknown, field: CatalogField, path: string): ArgumentIssue[] {
  if (field.type === "string") {
    return typeof value === "string" ? [] : [{ path, message: "must be a string" }];
  }
  if (field.type === "number") {
    return typeof value === "number" && Number.isFinite(value) ? [] : [{ path, message: "must be a number" }];
  }
  if (field.type === "string[]") {
    if (!Array.isArray(value) || value.some((entry) => typeof entry !== "string")) {
      return [{ path, message: "must be an array of strings" }];
    }
    return [];
  }
  // object[]
  if (!Array.isArray(value)) return [{ path, message: "must be an array of objects" }];
  const subFields = field.fields ?? [];
  const issues: ArgumentIssue[] = [];
  value.forEach((entry, index) => {
    const itemPath = `${path}[${index}]`;
    if (entry === null || typeof entry !== "object" || Array.isArray(entry)) {
      issues.push({ path: itemPath, message: "must be an object" });
      return;
    }
    const item = entry as Record<string, unknown>;
    for (const sub of subFields) {
      if (item[sub.name] === undefined) {
        if (sub.required) issues.push({ path: `${itemPath}.${sub.name}`, message: "is required" });
        continue;
      }
      issues.push(...validateFieldValue(item[sub.name], sub, `${itemPath}.${sub.name}`));
    }
    for (const key of Object.keys(item)) {
      if (!subFields.some((sub) => sub.name === key)) {
        issues.push({ path: `${itemPath}.${key}`, message: "is not an accepted field" });
      }
    }
  });
  return issues;
}

export function argumentValidator(
  toolName: string,
  toolSpec: CatalogTool,
  guard?: () => string | null,
): (args: unknown) => ArgumentIssue[] {
  return (args: unknown): ArgumentIssue[] => {
    const issues = validateArguments(toolSpec, args);
    if (issues.length === 0 && guard && GUARDED_TOOLS.has(toolName)) {
      const problem = guard();
      if (problem) issues.push({ path: "workspace", message: problem });
    }
    return issues;
  };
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
        items: {
          type: "object",
          properties: itemProps,
          required: itemRequired,
          additionalProperties: false,
        },
      };
    } else {
      properties[field.name] = { type: field.type };
    }
    if (field.required) required.push(field.name);
  }
  return { type: "object", properties, required, additionalProperties: false };
}

/** Hint texts are kind-driven, so they cover extension tools from a merged catalog too. */
export function hint(name: string, kind: CatalogTool["kind"]): string {
  if (kind === "escalation")
    return (
      `Recorded: ${name}. The flow is PARKED until a user event resumes it as a NEW Run — ` +
      "you will get freshly assembled context then. You must still end THIS Run with report_completion."
    );
  if (kind === "completion")
    return "Recorded: report_completion. The run can settle.";
  return `Recorded: ${name}. This call is a signal only — it writes nothing to GitHub; the content the user reads is your own gh comment.`;
}
