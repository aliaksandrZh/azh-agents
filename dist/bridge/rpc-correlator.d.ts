export interface RpcResponse {
    type: "response";
    id: string;
    command?: string;
    success?: boolean;
    error?: string;
    data?: {
        [key: string]: unknown;
    };
    [key: string]: unknown;
}
interface RpcRecord {
    type?: unknown;
    id?: unknown;
    success?: unknown;
    error?: unknown;
    [key: string]: unknown;
}
export declare class RpcCorrelator {
    private sequence;
    private readonly pending;
    private readonly send;
    private readonly timeoutMs;
    constructor(send: (line: string) => void, timeoutMs: number);
    onRecord(record: RpcRecord | null): boolean;
    command(type: string, extra?: Record<string, unknown>): Promise<RpcResponse>;
}
export declare class RpcCommandError extends Error {
    constructor(message: string);
}
export type PromptDisposition = "started" | "queued" | "handled" | undefined;
export declare function promptDisposition(response: {
    data?: {
        disposition?: unknown;
    };
} | null | undefined): PromptDisposition;
export {};
