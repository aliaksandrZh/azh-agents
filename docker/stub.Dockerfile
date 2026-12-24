# Stub agent image: the shared runtime base + the stub RPC CLI. The stub pins NO Pi
# deliberately — it speaks its own pi-RPC-shaped protocol — so it overrides the base's
# PI_AGENT_BIN/PI_AGENT_ARGS with the stub module from the package (ABSOLUTE path: the
# agent process runs with cwd = the workspace). The profile (agent.json + mcp.json) is
# materialized from the package's AGENTS registry, not from loose files.
# Runs as the image's non-root `node` user (uid 1000); the Run Worker chowns the per-Run
# mounts to it.
ARG AGENT_BASE_IMAGE
FROM ${AGENT_BASE_IMAGE}

RUN node --input-type=module -e \
      "import { materializeAgentProfile } from '/opt/agent-runtime/dist/index.js'; \
       materializeAgentProfile('stub', '/opt/pi-agent/profile');"

ENV PI_AGENT_BIN=node \
    PI_AGENT_ARGS=/opt/agent-runtime/dist/stub/cli.js

RUN chown -R node:node /opt/pi-agent/profile
USER node
