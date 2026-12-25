# The one parameterized agent image. The runtime (dist, node_modules, credential
# helpers) comes from the build context the provisioner assembles; the profile comes
# from the materialized Agent Definition. Everything agent-specific lives in the
# definition — this file has no per-agent branches.
# No pnpm install runs here, so no npm token is needed and none can leak into a layer.
ARG NODE_IMAGE
FROM ${NODE_IMAGE}
ARG NODE_IMAGE
ARG PI_VERSION

RUN test -n "$PI_VERSION" || { echo "PI_VERSION build arg required" >&2; exit 1; }

RUN apt-get update \
    && apt-get install -y --no-install-recommends bash ca-certificates git ripgrep python3 python3-pip python3-venv \
    && rm -rf /var/lib/apt/lists/* \
    && npm install -g --ignore-scripts "@earendil-works/pi-coding-agent@${PI_VERSION}" \
    && npm cache clean --force

COPY dist /opt/agent-runtime/dist
COPY node_modules /opt/agent-runtime/node_modules
COPY package.json /opt/agent-runtime/package.json

# tsc emits 0644 — the image is the consumer of the exec bit, so it sets it here,
# independent of how dist was produced.
RUN chmod +x /opt/agent-runtime/dist/bridge/cli.js /opt/agent-runtime/dist/mcp/cli.js \
             /opt/agent-runtime/dist/stub/cli.js /opt/agent-runtime/dist/entry/cli.js

RUN for bin in azh-agents-bridge azh-agents-mcp azh-agents-stub azh-agents-entry; do \
      ln -s "/opt/agent-runtime/dist/$(node -p "require('/opt/agent-runtime/package.json').bin['${bin}']" | sed 's|^\./||')" "/usr/local/bin/${bin}"; \
    done

COPY docker/helpers/gh-pat-file /usr/local/bin/gh
COPY docker/helpers/git-credential-pat-file /usr/local/bin/git-credential-pat-file
RUN chmod +x /usr/local/bin/git-credential-pat-file /usr/local/bin/gh

# The materialized profile: manifest, merged tool catalog, credential bindings
# (pointers only — values are runtime-mounted secrets), settings, models, skills.
COPY profile/ /opt/pi-agent/profile/

LABEL pi.version="${PI_VERSION}"

WORKDIR /workspace

# Credential pointer envs are NOT baked here: the entry exports them at container
# start from the profile's credentials.json, so each agent carries its own bindings.
ENV PI_CODING_AGENT_DIR=/opt/pi-agent/profile \
    PI_AGENT_BIN=pi \
    PI_AGENT_ARGS="--mode rpc" \
    PI_COMPLETION_NUDGES=2 \
    PI_MCP_PROBE_TIMEOUT_SECONDS=5 \
    PI_HEARTBEAT_SECONDS=15 \
    PI_EVENT_CADENCE_SECONDS=5

ENTRYPOINT ["/usr/local/bin/azh-agents-entry"]
CMD ["azh-agents-bridge"]
