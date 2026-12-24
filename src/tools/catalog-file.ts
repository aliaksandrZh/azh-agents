import { readFileSync } from "node:fs";
import { validateSafe } from "@aliaksandrzh/azh-ts-toolkit";
import type { ToolCatalog } from "./catalog.ts";

const FIELD_TYPES = ["string", "number", "string[]", "object[]"] as const;
const TOOL_KINDS = ["escalation", "completion", "ack"] as const;

/**
 * Readers and validators for a Tool Catalog carried as a JSON file — the compiled
 * default catalog's serialized form, and the consumer's `tool-catalog.json`
 * extension inside an agent definition. Validation is toolkit-only and collects
 * every problem into named, actionable errors; nothing is silently coerced.
 */
export function readToolCatalogFile(path: string, label = "tool-catalog.json"): ToolCatalog {
  let parsed: unknown;
  try {
    parsed = JSON.parse(readFileSync(path, "utf8"));
  } catch (error) {
    throw new Error(`${label}: unreadable or not JSON — ${(error as Error).message}`);
  }
  const problems = validateToolCatalog(parsed, label);
  if (problems.length > 0) throw new Error(problems.join("; "));
  return parsed as ToolCatalog;
}

/** Merges a consumer extension over the default catalog: add-only, conflicts rejected. */
export function mergeToolCatalogs(defaultCatalog: ToolCatalog, extension: ToolCatalog): {
  catalog: ToolCatalog;
  problems: string[];
} {
  const problems: string[] = [];
  const merged: ToolCatalog = { tools: { ...defaultCatalog.tools } };
  for (const [name, spec] of Object.entries(extension.tools)) {
    if (name in defaultCatalog.tools) {
      problems.push(`tool '${name}' already exists in the default tool catalog — extensions may only add new tools`);
      continue;
    }
    merged.tools[name] = spec;
  }
  return { catalog: merged, problems };
}

export function validateToolCatalog(value: unknown, label = "tool-catalog.json"): string[] {
  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    return [`${label} must be a JSON object`];
  }
  const record = value as Record<string, unknown>;
  if (record.tools === undefined) return [`${label}: 'tools' must be present (use {} for no tools)`];
  if (record.tools === null || typeof record.tools !== "object" || Array.isArray(record.tools)) {
    return [`${label}: 'tools' must be an object of tool name to tool spec`];
  }
  const problems: string[] = [];
  for (const [name, rawSpec] of Object.entries(record.tools)) {
    if (!/^[a-z][a-z0-9_]*$/.test(name)) {
      problems.push(`${label}: tool name '${name}' must match [a-z][a-z0-9_]*`);
      continue;
    }
    if (rawSpec === null || typeof rawSpec !== "object" || Array.isArray(rawSpec)) {
      problems.push(`${label}: '${name}' must be an object`);
      continue;
    }
    const spec = rawSpec as Record<string, unknown>;
    const carrier = validateSafe(spec.carrier as string, `${label}: '${name}'.carrier`).asString();
    if (carrier !== "communication") {
      problems.push(`${label}: '${name}'.carrier must be 'communication'`);
    }
    const kind = validateSafe(spec.kind as string, `${label}: '${name}'.kind`);
    if (kind.asEnum(TOOL_KINDS) === null) {
      problems.push(`${label}: '${name}'.kind must be one of: ${TOOL_KINDS.join(", ")}`);
    }
    const description = validateSafe(spec.description as string, `${label}: '${name}'.description`);
    if (description.nonEmpty().asString() === null) {
      problems.push(`${label}: '${name}'.description must be a non-empty string`);
    }
    if (!Array.isArray(spec.fields)) {
      problems.push(`${label}: '${name}'.fields must be an array`);
      continue;
    }
    spec.fields.forEach((rawField, index) => {
      problems.push(...validateCatalogField(rawField, `${label}: '${name}'.fields[${index}]`));
    });
  }
  return problems;
}

function validateCatalogField(value: unknown, label: string): string[] {
  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    return [`${label} must be an object`];
  }
  const field = value as Record<string, unknown>;
  const problems: string[] = [];
  const name = validateSafe(field.name as string, `${label}.name`).nonEmpty().asString();
  if (name === null) {
    return [`${label}.name must be a non-empty string`];
  }
  if (!/^[a-z][a-zA-Z0-9]*$/.test(name)) {
    problems.push(`${label}.name '${name}' must match [a-z][a-zA-Z0-9]*`);
  }
  const type = validateSafe(field.type as string, `${label}.type`).asString();
  if (type === null || !(FIELD_TYPES as readonly string[]).includes(type)) {
    problems.push(`${label}.type must be one of: ${FIELD_TYPES.join(", ")}`);
    return problems; // nested checks depend on a known type
  }
  const required = validateSafe(field.required as boolean, `${label}.required`).asBool();
  if (required === null) {
    problems.push(`${label}.required must be a boolean`);
  }
  if (type === "object[]") {
    if (!Array.isArray(field.fields)) {
      problems.push(`${label}.fields is required for type 'object[]'`);
    } else {
      field.fields.forEach((sub, index) => {
        problems.push(...validateCatalogField(sub, `${label}.fields[${index}]`));
      });
    }
  }
  return problems;
}
