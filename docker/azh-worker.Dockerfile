# azh-worker profile image: agent-runtime-base + the worker's toolchain and the BAKED SKILLS.
# The agent delta is data: the profile (agent.json + APPEND_SYSTEM.md + settings + skills) is
# materialized from the package's AGENTS registry; mcp.json is generated at materialization —
# the seven communication signals ride the communication MCP transport; there is no GitHub
# MCP server — `gh` is the worker's one GitHub interface (the gh CLI below shares the write
# PAT with git push).
# The profile carries NO language SDK of its own: the base image ships Node.js + the distro
# Python, git and ripgrep — a served repository's toolchain comes with the repository.
# Build plane: every pin is passed as a build arg by the deploy recipes — no defaults.
ARG AGENT_BASE_IMAGE
ARG DOCKER_CLI_IMAGE
ARG DOCKER_COMPOSE_IMAGE

# Docker CLI + compose plugin: projects the agent serves may drive `docker compose` against
# their VM's daemon (DOCKER_HOST, unsecured TCP — the image ships the CLI only, never a
# daemon). Same version family as the daemon in the base VM image; a daemon major bump = bump
# both pins together.
FROM ${DOCKER_CLI_IMAGE} AS docker-cli
FROM ${DOCKER_COMPOSE_IMAGE} AS docker-compose

FROM ${AGENT_BASE_IMAGE}
# gh CLI: the worker's one GitHub API interface (it already holds the push carve-out
# credential). Pinned upstream .deb from the official cli/cli release, checksum-verified at
# build — never a curl|bash of an unversioned script.
ARG GH_VERSION
ARG TARGETARCH

RUN apt-get update \
    && apt-get install -y --no-install-recommends curl \
    && rm -rf /var/lib/apt/lists/* \
    && curl -fsSL -o "/tmp/gh_${GH_VERSION}_linux_${TARGETARCH}.deb" "https://github.com/cli/cli/releases/download/v${GH_VERSION}/gh_${GH_VERSION}_linux_${TARGETARCH}.deb" \
    && curl -fsSL -o /tmp/gh.checksums "https://github.com/cli/cli/releases/download/v${GH_VERSION}/gh_${GH_VERSION}_checksums.txt" \
    && grep "  gh_${GH_VERSION}_linux_${TARGETARCH}.deb" /tmp/gh.checksums | (cd /tmp && sha256sum -c -) \
    && dpkg -i "/tmp/gh_${GH_VERSION}_linux_${TARGETARCH}.deb" \
    && rm -f "/tmp/gh_${GH_VERSION}_linux_${TARGETARCH}.deb" /tmp/gh.checksums

COPY --from=docker-cli /usr/local/bin/docker /usr/local/bin/docker
COPY --from=docker-compose /usr/local/libexec/docker/cli-plugins/docker-compose \
    /usr/local/lib/docker/cli-plugins/docker-compose

COPY docker/helpers/git-credential-pat-file /usr/local/bin/git-credential-pat-file
COPY docker/helpers/gh-pat-file /usr/local/bin/gh

# The profile lands at /opt/pi-agent/profile: agent.json + APPEND_SYSTEM.md + settings +
# models + skills + the generated mcp.json, all from the package's AGENTS registry.
RUN node --input-type=module -e \
      "import { materializeAgentProfile } from '/opt/agent-runtime/dist/index.js'; \
       materializeAgentProfile('azh-worker', '/opt/pi-agent/profile');"

# Agent packages declared in the materialized settings.json are BAKED here, so no per-Run pi
# start reconciles a missing install (offline-safe starts). `pi install` with the spec already
# declared in settings.json is idempotent. Bump the pin in src/agents/azh-worker/settings.json
# and here together.
RUN PI_CODING_AGENT_DIR=/opt/pi-agent/profile PI_TELEMETRY=0 PI_SKIP_VERSION_CHECK=1 \
    pi install npm:modern-web-guidance@1.0.3 \
    && pi install npm:pi-subagents@0.90.0

# The token-file path pointer is non-secret configuration only — the token VALUE stays in the
# host-managed read-only secret file. The worker holds the repo-scoped WRITE PAT, and it serves
# every GitHub write the worker performs. CC_COMPLETION_GUARD is deliberately NOT set: the
# worker's clarify/spec Runs settle without a pushed branch.
ENV GIT_CLONE_TOKEN_FILE=/run/secrets/github-write-pat.txt

RUN chmod +x /usr/local/bin/git-credential-pat-file /usr/local/bin/gh \
    && chown -R node:node /opt/pi-agent/profile
USER node
