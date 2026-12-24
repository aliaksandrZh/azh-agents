import type { AgentSpawner } from "./ports.ts";
export declare function createAgentSpawner(bin: string, options: {
    cwd: string;
    env: NodeJS.ProcessEnv;
}): AgentSpawner;
