import { type CatalogTool, type ToolCatalog } from "../tools/catalog.ts";
export declare const TOOLS: Readonly<Record<string, CatalogTool & {
    name: string;
}>>;
export declare const VOCABULARY: ReadonlySet<string>;
export declare const ESCALATION_TOOLS: ReadonlySet<string>;
export declare const isCommunicationTool: (name: string) => boolean;
/** Tools from any catalog (default, merged or extension) that mark themselves escalation. */
export declare function escalationToolNames(catalog: ToolCatalog): ReadonlySet<string>;
export interface ArgumentIssue {
    path: string;
    message: string;
}
/**
 * Validates MCP tool-call arguments directly against the catalog's field rows — the
 * catalog is the single source of the argument shape, so no separate schema language
 * is needed. Strict: unknown argument keys are rejected.
 */
export declare function validateArguments(toolSpec: CatalogTool, args: unknown): ArgumentIssue[];
export declare function argumentValidator(toolName: string, toolSpec: CatalogTool, guard?: () => string | null): (args: unknown) => ArgumentIssue[];
export interface JsonSchemaField {
    name: string;
    type: string;
    required: boolean;
}
export declare function jsonSchema(toolSpec: CatalogTool): {
    type: "object";
    properties: Record<string, unknown>;
    required: string[];
    additionalProperties: false;
};
/** Hint texts are kind-driven, so they cover extension tools from a merged catalog too. */
export declare function hint(name: string, kind: CatalogTool["kind"]): string;
