import type { AgentProfile } from "../profile.ts";

export const stubProfile: AgentProfile = {
  name: "stub",
  manifest: {
    name: "stub",
    clone_mode: "none",
    tools: [],
    prompt: null,
    forward_progress_events: [],
    resources: { cpu: 1.0, memory: "512MiB" },
  },
  assetFiles: [],
};
