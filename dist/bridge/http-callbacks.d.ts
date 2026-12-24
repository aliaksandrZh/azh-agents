import type { CallbackPoster } from "./ports.ts";
export interface HttpCallbacksConfig {
    baseUrl: string;
    runToken: string;
    timeoutMs: number;
    log: (line: string) => void;
}
export declare function createCallbackPoster(config: HttpCallbacksConfig): CallbackPoster;
