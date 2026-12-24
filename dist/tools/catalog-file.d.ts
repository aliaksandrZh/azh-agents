import type { ToolCatalog } from "./catalog.ts";
/**
 * Readers and validators for a Tool Catalog carried as a JSON file — the compiled
 * default catalog's serialized form, and the consumer's `tool-catalog.json`
 * extension inside an agent definition. Validation is toolkit-only and collects
 * every problem into named, actionable errors; nothing is silently coerced.
 */
export declare function readToolCatalogFile(path: string, label?: string): ToolCatalog;
/** Merges a consumer extension over the default catalog: add-only, conflicts rejected. */
export declare function mergeToolCatalogs(defaultCatalog: ToolCatalog, extension: ToolCatalog): {
    catalog: ToolCatalog;
    problems: string[];
};
export declare function validateToolCatalog(value: unknown, label?: string): string[];
