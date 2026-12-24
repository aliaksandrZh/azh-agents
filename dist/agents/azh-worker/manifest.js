export const azhWorkerProfile = {
    name: "azh-worker",
    manifest: {
        name: "azh-worker",
        clone_mode: "branch-continue",
        tools: [
            "request_clarification",
            "request_decision",
            "report_blocker",
            "report_env_issue",
            "report_pr_creation",
            "report_progress",
            "report_completion",
        ],
        require_spec_approval: true,
        system_prompt: "/opt/pi-agent/profile/APPEND_SYSTEM.md",
        forward_progress_events: [],
        resources: { cpu: 2.0, memory: "2GiB" },
    },
    assetFiles: [
        { source: "APPEND_SYSTEM.md", target: "APPEND_SYSTEM.md" },
        { source: "settings.json", target: "settings.json" },
        { source: "models.json", target: "models.json" },
        { source: "skills", target: "skills" },
    ],
};
