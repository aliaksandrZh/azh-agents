# The agent runtime base: everything runtime-owned, one per package build. Agent
# definitions build FROM this image; an agent delta adds only its own data. The pi
# version is pinned here — bumping it is this file's change, not a consumer's.
FROM node:26-slim

RUN apt-get update \
    && apt-get install -y --no-install-recommends bash ca-certificates git ripgrep python3 python3-pip python3-venv \
    && rm -rf /var/lib/apt/lists/* \
    && npm install -g --ignore-scripts "@earendil-works/pi-coding-agent@1.6.0" \
    && npm cache clean --force

COPY dist /opt/agent-runtime/dist
COPY package.json /opt/agent-runtime/package.json

RUN chmod +x /opt/agent-runtime/dist/bridge/cli.js /opt/agent-runtime/dist/mcp/cli.js \
             /opt/agent-runtime/dist/stub/cli.js /opt/agent-runtime/dist/entry/cli.js

# azh-agents#13: package.json bin entries are repo-relative ("./dist/<module>/cli.js"),
# so the target resolves against /opt/agent-runtime, not /opt/agent-runtime/dist.
RUN for bin in azh-agents-bridge azh-agents-mcp azh-agents-stub azh-agents-entry; do \
      ln -s "/opt/agent-runtime/$(node -p "require('/opt/agent-runtime/package.json').bin['${bin}']" | sed 's|^\./||')" "/usr/local/bin/${bin}"; \
    done

COPY docker/helpers/gh-pat-file /usr/local/bin/gh
COPY docker/helpers/git-credential-pat-file /usr/local/bin/git-credential-pat-file
RUN chmod +x /usr/local/bin/git-credential-pat-file /usr/local/bin/gh

LABEL pi.version="1.6.0"
# The entry-prelude contract version (clone modes, env names, baked paths, exit codes)
# declared in docs/worker-integration.md; a consumer verifies this label at base-verify
# time, so a base bump that changes the surface fails the build instead of a run.
LABEL agent-runtime.entry-contract="1"
# The events wire contract version (endpoint, auth header, route/body envelope, status
# codes, delivery semantics) declared in docs/worker-integration.md; verified by
# consumers at base-verify time, same as the entry-contract label.
LABEL agent-runtime.wire="1"

WORKDIR /workspace

ENV PI_CODING_AGENT_DIR=/opt/.pi/agent \
    PI_AGENT_BIN=pi \
    PI_COMPLETION_NUDGES=2 \
    PI_HEARTBEAT_SECONDS=15 \
    PI_EVENT_CADENCE_SECONDS=5

ENTRYPOINT ["/usr/local/bin/azh-agents-entry"]
CMD ["azh-agents-bridge"]
