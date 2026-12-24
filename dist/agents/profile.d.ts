export type CloneMode = "none" | "plain" | "branch-continue" | "pinned-review";
export interface AgentProfileManifest {
    name: string;
    clone_mode: CloneMode;
    tools: string[];
    prompt?: string | null;
    forward_progress_events: string[];
    resources: {
        cpu: number;
        memory: string;
    };
    require_spec_approval?: boolean;
    system_prompt?: string;
}
export interface ProfileAsset {
    source: string;
    target: string;
}
export interface AgentProfile {
    name: string;
    manifest: AgentProfileManifest;
    assetFiles: readonly ProfileAsset[];
}
