import { z } from "zod";
import { type CatalogTool } from "../tools/catalog.ts";
export declare const TOOLS: Readonly<Record<string, CatalogTool & {
    name: string;
}>>;
export declare const VOCABULARY: ReadonlySet<string>;
export declare const ESCALATION_TOOLS: ReadonlySet<string>;
export declare const isCommunicationTool: (name: string) => boolean;
export declare function zodSchema(toolSpec: CatalogTool & {
    name?: string;
}, guard?: () => string | null): z.ZodTypeAny;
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
export declare function hint(name: string): string;
