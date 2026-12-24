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
export declare const TOOLS_CATALOG: ToolCatalog;
export declare const CATALOG: Readonly<Record<string, CatalogTool>>;
export declare const communicationTools: () => [string, CatalogTool][];
