export declare class EnvError extends Error {
    constructor(message: string);
}
type Env = NodeJS.ProcessEnv;
export declare function requiredEnv(env: Env, name: string): string;
export declare function requiredInt(env: Env, name: string): number;
export declare function requiredIntList(env: Env, name: string): number[];
export declare function clampSeconds(value: unknown, fallback: number): number;
export {};
