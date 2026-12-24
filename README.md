# azh-agents

The shared TypeScript runtime for Pi coding agents: the Runtime Bridge, the communication
MCP server, the stub RPC agent, the container clone-prelude entry, and the agent profile
registry (`AGENTS`). Consumed as a package by the workers (`ai-worker-02`) and built into
the agent container images by the `docker/` directory.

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
| Communication MCP server | `azh-agents-mcp` | Exposes ONLY the agent manifest's communication tools (intersection with the seven-signal vocabulary) over MCP stdio; validates payloads with zod, answers with hints. |
| mcp.json generator | `azh-agents-generate-mcpjson` | Emits the profile's `mcp.json` from its `agent.json` manifest. |
| Stub agent | `azh-agents-stub` | The pi-RPC-shaped fake agent (scenario levers: `succeed`, `no_completion`, `escalate`, `bad_payload`, `fail`, `hang`, `never_start`, `permission_denied`, `mcp_failed`, `worker_loop`). |
| Container entry | `azh-agents-entry` | The clone prelude "token → clone → scrub", parameterized by the profile manifest's `clone_mode` (`none`, `plain`, `branch-continue`, `pinned-review`). |

The worker-repository integration guide — starting, stopping and communicating with the
agents (run tree, env contract, the `/events` callback surface, the completion mandate,
stub levers) — lives in [`docs/worker-integration.md`](docs/worker-integration.md).

## Agent profiles

The `AGENTS` registry is the single source of the agent profiles. Each profile is the
manifest (clone mode, tools, forward allow-list, resources) plus its materializable assets
(boot prompt, settings, models, skills). A new agent is a new data directory under
`src/agents/` plus one registry entry.

```ts
import { AGENTS, materializeAgentProfile } from "@aliaksandrzh/azh-agents";

Object.keys(AGENTS); // ["azh-worker", "stub"]

// writes agent.json, APPEND_SYSTEM.md, settings.json, models.json, skills/, mcp.json
materializeAgentProfile("azh-worker", "/opt/pi-agent/profile", {
  mcpBundlePath: "/opt/agent-runtime/dist/mcp/cli.js",
});
```

`materializeAgentProfile` replaces the target directory's content and validates that the
profile's tools are declared in the communication tool catalog — an invalid profile fails
closed. The image builds call it (see `docker/stub.Dockerfile`, `docker/azh-worker.Dockerfile`);
a worker passes the profile name as a parameter.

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

The token travels only through the host-managed file at `GIT_CLONE_TOKEN_FILE`; it is
scrubbed from every remote URL after cloning and never enters env vars, git config, or
image layers.

## Container images

`docker/` builds the images:

- `docker/base.Dockerfile` — the shared agent runtime base (Node + pinned Pi + the
  package's bins). The build needs a GitHub Packages read token as a build secret:
  `docker build --secret id=npm_token,src=<token-file> ...`
- `docker/stub.Dockerfile`, `docker/azh-worker.Dockerfile` — slim profile layers whose
  delta is data materialized from the `AGENTS` registry.
- `docker/helpers/` — the git/gh credential helpers that read the mounted token file per
  call (never a remote URL, never persisted config, never a long-lived env var).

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
