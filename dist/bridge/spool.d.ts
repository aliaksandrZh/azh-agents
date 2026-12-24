import type { Spool } from "./ports.ts";
export declare function openSpool(spoolDir: string, options?: {
    onTerminalDelivered?: () => void;
}): Spool;
export declare const terminalRoutes: readonly ["completed", "failed", "cancelled"];
