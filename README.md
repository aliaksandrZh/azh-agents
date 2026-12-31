# azh-agents

The shared TypeScript runtime for Pi coding agents: the Runtime Bridge, the communication
MCP server, the stub RPC agent, the container clone-prelude entry, and the agent
definition loader. The package ships NO agents — agents are defined outside
it (see [`docs/adr/0001-external-agent-definitions.md`](docs/adr/0001-external-agent-definitions.md))
and consumed as a package by the workers (`ai-worker-02`).

Requires Node.js 26 or newer.

## Install

The package publishes to GitHub Packages under the `@aliaksandrzh` scope. Configure the
registry once (copy `.npmrc.example` to `.npmrc` and set your token):

```sh
cp .npmrc.example .npmrc
```

```sh
pnpm add @aliaksandrzh/azh-agents
```

## What ships in the package

| Component | Bin | Purpose |
|---|---|---|
| Runtime Bridge | `azh-agents-bridge` | Supervises the agent (real Pi in `--mode rpc` or the stub) inside the agent container, maps the RPC event stream to RunEvents, spools every callback durably before sending, delivers to the worker's `/events` endpoint, owns the completion mandate and the stop sequence. |
| Events Listener | — | The worker side of `/events`: an HTTP listener (`@aliaksandrzh/azh-agents/events-listener`) that receives the bridge's deliveries — `{ route, body }` with `x-run-token` — validates the wire shape, and hands each AgentEvent to the consumer's `authorize` and `onAgentEvent`. Serves deliveries concurrently, answers after the injected callbacks resolve, guarantees at-least-once in per-Run arrival order; dedup and effect ordering belong to the consumer. The full wire surface is a declared contract in [`docs/worker-integration.md`](docs/worker-integration.md) (label `agent-runtime.wire`). |
| Communication MCP server | `azh-agents-mcp` | Exposes ONLY the agent manifest's communication tools (intersection with the merged tool catalog) over MCP stdio; validates payloads against the catalog field rows, answers with hints. |
| Stub agent | `azh-agents-stub` | The pi-RPC-shaped fake agent (scenario levers: `succeed`, `no_completion`, `escalate`, `bad_payload`, `fail`, `hang`, `never_start`, `permission_denied`, `mcp_failed`, `worker_loop`). |
| Container entry | `azh-agents-entry` | The clone prelude "token file → credential helper → clone", parameterized by the profile manifest's `clone_mode` (`none`, `plain`, `branch-continue`, `pinned-review`). |

The worker-repository integration guide — starting, stopping and communicating with the
agents (run tree, env contract, the `/events` callback surface, the completion mandate,
stub levers) — lives in [`docs/worker-integration.md`](docs/worker-integration.md).

## Agent definitions

There is no agent registry: an agent is a **definition directory** owned by the consumer,
one subdirectory per agent:

```text
agent-definitions/
└── azh-worker/
    ├── agent.json          # manifest: clone mode, tools, forward allow-list, resources
    ├── tool-catalog.json   # optional: NEW communication tools (conflicts rejected)
    ├── credentials.json    # optional: credential bindings — pointers only, never values
    ├── mcp.json            # optional: EXTRA MCP servers, merged over the generated file
    ├── APPEND_SYSTEM.md    # boot prompt, settings.json, models.json
    └── skills/
```

```ts
import { materializeAgentProfile } from "@aliaksandrzh/azh-agents";

// writes agent.json, tools-catalog.json, credentials.json (when any), assets, mcp.json
materializeAgentProfile("azh-worker", "/opt/pi-agent/profile", {
  definitionsDir: "./agent-definitions",
  mcpBundlePath: "/opt/agent-runtime/dist/mcp/cli.js",
});
```

`materializeAgentProfile` replaces the target directory's content and validates the whole
definition with `azh-ts-toolkit` (no zod) — an invalid definition fails closed before any
build. A `tool-catalog.json` extension may add tools; the merged catalog is materialized
beside `agent.json` and the MCP server and bridge route policy load it file-first.

An optional definition-level `mcp.json` declares EXTRA MCP servers, merged over the
generated communication-only file at materialization; an entry named `communication`
collides with the generated one and is a validation error, so definitions never hardcode
image-internal paths. The generated entry's manifest argument defaults to the
runtime-stable `/opt/pi-agent/profile/agent.json` (override with `manifestArgPath` when
materializing outside the image layout).

The whole surface — loader/validator/materializer, the tool catalog and its file readers,
and the mcp.json generator/merger — is importable as `@aliaksandrzh/azh-agents/definitions`.

### Communication tools

The manifest's `tools` array names the signals the agent will emit — the bridge forwards
them to the worker's `/events` endpoint on route `tool`, intersected with this catalog.
Pick the agent's tools from this list (the compiled default; a `tool-catalog.json`
extension may add more):

| Tool | Kind | Fields | Meaning |
| --- | --- | --- | --- |
| `request_clarification` | escalation | `commentUrl?` | Missing information: post the question via `gh` yourself, then report the comment URL. The flow parks until `@bot /resume`. |
| `report_blocker` | escalation | `commentUrl?` | A blocker you cannot resolve independently. Post the report via `gh`, then report the URL. Parks until `@bot /resume`. |
| `request_decision` | escalation | `commentUrl?` | A decision only the user can make. Post the request via `gh`, then report the URL. Parks until `@bot /resume`. |
| `report_env_issue` | escalation | `commentUrl?` | An environment or access problem blocking execution. Parks until the user restores the environment and resumes. |
| `report_pr_creation` | ack | `prUrl` (required) | The PR you created yourself via `gh` (with `Closes #<issue>`); the URL is the signal — this call writes nothing to GitHub. |
| `report_progress` | ack | `status` (required) | Where the work stands, one label from the fixed vocabulary: grilling / writing-spec / implementing / verifying / delivered. |
| `report_completion` | completion | — | The mandatory final call of every Run; a Run that ends without it has failed. |

Escalations park the flow for exactly one user reply; acks record a fact and continue;
completion ends the Run. The compiled source of truth lives in `src/tools/catalog.ts`.

## Building an agent image

Images are built in two layers by the consumer (no provisioning API in the package):

```sh
# 1. the runtime base — the script runs from the repository root and fails loudly
#    without a prior pnpm build (the bundle inlines the package's dependencies:
#    dist/ is self-contained, the image needs no node_modules)
./docker/build-runtime-base.sh            # tags agent-runtime-base:<package version>
./docker/build-runtime-base.sh <tag>      # custom tag

# 2. the agent delta — a staging context holding the materialized profile under
#    profile/ (materializeAgentProfile above) plus the definition's own Dockerfile,
#    built FROM ${AGENT_BASE_IMAGE}
cp agent-definitions/azh-worker/Dockerfile /tmp/ctx/
docker build --build-arg AGENT_BASE_IMAGE=agent-runtime-base -t azh-worker /tmp/ctx
```

No tokens ever enter an image: neither build runs a package install, and credential
values reach the container at runtime through mounts/env, guided by the definition's
bindings (the entry exports the pointers from the materialized `credentials.json`).

## Runtime Bridge

The bridge is a long-running process composed from a strict env contract (the worker
injects `PI_*` per-run pointers, `BRIDGE_*` timings, and the agent binary). It fails
loudly (exit 4) when a required value is missing.

```sh
azh-agents-bridge
```

Library consumers can run the orchestration directly against injected ports instead of
the container env:

```ts
import { runBridge } from "@aliaksandrzh/azh-agents/bridge";

const exitCode = await runBridge(config, deps, stopRequested);
```

The bridge's contracts:

- Every callback is spooled to the durable per-Run spool BEFORE its first send; delivery
  completes only on the worker's `/events` persistence acknowledgement (2xx); a delivered
  terminal writes `.terminal-delivered`.
- Each observed, error-free call of a manifest-listed communication tool becomes exactly
  one `tool` route callback with the deterministic eventId `<runId>-tool-<callId>`;
  `report_completion` is terminal-only, never a `tool` callback.
- `forward_progress_events` (the profile manifest) gates route `events` at the send
  boundary; routes `tool`/`completed`/`failed`/`cancelled` always pass.
- After every `agent_settled` the completion mandate verifies the observed
  `report_completion`; a settle without it is nudged back into the same RPC session at
  most `PI_COMPLETION_NUDGES` times, then fails the run with `outcome_missing`. A
  permission-denied completion fails immediately with `required_permission_denied`.
- SIGTERM (the container stop) owns the terminal: clear_queue → abort/abort_bash → settle
  wait → stdin close → SIGTERM → SIGKILL → child-tree verification → the terminal
  `cancelled` callback.
- The MCP status probe runs before the task prompt; a failed server fails the run with
  `mcp_unavailable` carrying pi's full `/mcp` status.

## Communication MCP server

```sh
node dist/mcp/cli.js /path/to/agent.json
```

Only manifest tools inside the communication vocabulary register. An invalid payload is
answered with a JSON-RPC error naming the offending field. With `CC_COMPLETION_GUARD` set
to the workspace path, the delivery tools additionally verify the workspace git state
(the agent branch exists, is not the default branch, and is pushed to origin) before a
call reaches the Orchestrator.

## Container entry

```sh
azh-agents-entry <command...>
```

The clone prelude reads `clone_mode` from `/opt/pi-agent/profile/agent.json`:

- `none` — no clone prelude at all (the stub: proves the pipeline without credentials)
- `plain` — clone the repository's default branch (planner)
- `branch-continue` — clone `GIT_CLONE_BRANCH` (coder), plus the commit identity and the
  push credential helper
- `pinned-review` — read-only pinned review checkout: clone `--no-checkout`, fetch the
  pinned head (`refs/pull/<n>/head` fallback), verify the pinned SHA, derive the review
  base locally via merge-base, write `.review/diff.patch`, then make the tree read-only

The full prelude surface — clone modes, the env names the entry reads, the baked paths,
and the exit codes — is a declared contract in
[`docs/worker-integration.md`](docs/worker-integration.md) (label
`agent-runtime.entry-contract`).

The token travels only through the host-managed file at `GIT_CLONE_TOKEN_FILE`: git
authenticates through the credential helper (`/usr/local/bin/git-credential-pat-file`,
passed inline to the clone and persisted in the repo config where pushes/fetches need
it) answering from that file. The token never enters any remote URL, env var, git
config value, or image layer.

## Container images

Images are built in two layers:

- `docker/runtime.Dockerfile` — the runtime base (`agent-runtime:base`): Node, the pinned
  Pi, the pinned gh CLI (checksum-verified official .deb), the package's bundled dist and
  bins, the credential helpers, the entrypoint. Built
  by the consumer from the package root; it runs no package install, so no registry
  token is needed and none can leak into a layer. The base declares its contracts as
  LABELs — `agent-runtime.entry-contract` pins the entry-prelude contract version,
  `agent-runtime.wire` pins the events wire contract version
  ([`docs/worker-integration.md`](docs/worker-integration.md)); consumers verify the
  labels at build time.
- each agent definition's `Dockerfile` — the delta: `FROM ${AGENT_BASE_IMAGE}` (supplied
  at build time via a build arg, agents never name a specific base) plus the materialized
  profile. Agent authors copy the fixture's delta and add only what their agent needs.
- `docker/helpers/` — the git/gh credential helpers that read the mounted token file per
  call (never a remote URL, never persisted config, never a long-lived env var). The
  shipped `gh` wrapper shadows `/usr/bin/gh` — the pinned binary the base itself
  installs — and injects `GH_TOKEN` from the token file for the call.

## Development

```sh
pnpm install
pnpm typecheck
pnpm test:unit
pnpm test:integration
pnpm build
```

The unit suite is pure (temp directories and fakes only). The integration suite spawns
real processes: the bridge end-to-end against the stub and a fake worker `/events`
endpoint, the MCP server over stdio with real git workspaces, the stub's scenario levers,
and the entry's clone modes against real local git remotes. It runs in CI on every push.

## Publishing

Publishing is tag-driven: push a `v*` tag matching the package version
(`v0.0.1` for version `0.0.1`) and the publish workflow verifies, tests, builds and
publishes to GitHub Packages.
