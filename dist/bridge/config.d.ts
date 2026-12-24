import type { BridgeRunConfig } from "./ports.ts";
export interface AgentCommand {
    bin: string;
    args: string[];
}
export declare function parseBridgeConfig(env: NodeJS.ProcessEnv, defaultAgentCommand: AgentCommand): BridgeRunConfig;
export declare function terminalMarkerPath(spoolDir: string): string;
