ARG NODE_IMAGE
ARG PI_VERSION

FROM ${NODE_IMAGE} AS build
ARG NODE_IMAGE
ARG PI_VERSION
RUN test -n "$PI_VERSION" || { echo "PI_VERSION build arg required" >&2; exit 1; }
WORKDIR /build/runtime
COPY package.json pnpm-lock.yaml ./
RUN corepack enable \
    && npm install -g pnpm@12.30.1
# The @aliaksandrzh scope lives on GitHub Packages — the build plane supplies a read
# token as a build secret (docker build --secret id=npm_token,src=<token-file>).
# An unpinned or unauthenticated build fails loudly.
RUN --mount=type=secret,id=npm_token \
    test -s /run/secrets/npm_token || { echo "npm_token build secret required (a GitHub Packages read token for @aliaksandrzh)" >&2; exit 1; } \
    && printf '@aliaksandrzh:registry=https://npm.pkg.github.com\n//npm.pkg.github.com/:_authToken=%s\n' "$(cat /run/secrets/npm_token)" > /build/runtime/.npmrc \
    && pnpm install --frozen-lockfile \
    && rm -f /build/runtime/.npmrc
COPY . /build/runtime/
RUN pnpm build

FROM ${NODE_IMAGE}
ARG NODE_IMAGE
ARG PI_VERSION
RUN test -n "$NODE_IMAGE" || { echo "NODE_IMAGE build arg required" >&2; exit 1; } \
    && test -n "$PI_VERSION" || { echo "PI_VERSION build arg required" >&2; exit 1; }
RUN apt-get update \
    && apt-get install -y --no-install-recommends bash ca-certificates git ripgrep python3 python3-pip python3-venv \
    && rm -rf /var/lib/apt/lists/* \
    && npm install -g --ignore-scripts "@earendil-works/pi-coding-agent@${PI_VERSION}" \
    && npm cache clean --force

COPY --from=build /build/runtime/dist /opt/agent-runtime/dist
COPY --from=build /build/runtime/node_modules /opt/agent-runtime/node_modules
COPY --from=build /build/runtime/package.json /opt/agent-runtime/package.json

RUN for bin in azh-agents-bridge azh-agents-mcp azh-agents-stub azh-agents-entry azh-agents-generate-mcpjson; do \
      ln -s "/opt/agent-runtime/dist/$(node -p "require('/opt/agent-runtime/package.json').bin['${bin}']" | sed 's|^\./||')" "/usr/local/bin/${bin}"; \
    done

LABEL pi.version="${PI_VERSION}"

WORKDIR /workspace
RUN mkdir -p /opt/pi-agent/profile

ENV PI_CODING_AGENT_DIR=/opt/pi-agent/profile \
    PI_AGENT_BIN=pi \
    PI_AGENT_ARGS="--mode rpc" \
    PI_COMPLETION_NUDGES=2 \
    PI_MCP_PROBE_TIMEOUT_SECONDS=5 \
    PI_HEARTBEAT_SECONDS=15 \
    PI_EVENT_CADENCE_SECONDS=5

ENTRYPOINT ["/usr/local/bin/azh-agents-entry"]
CMD ["azh-agents-bridge"]
