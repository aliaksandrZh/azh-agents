# Using the agents from a worker repository

This document is for the worker repositories (the control plane that spawns and supervises
agent containers — `ai-worker-01` today, `ai-worker-02` next). It covers the whole cycle:
how an agent is assembled from the package, how a run is started, how the worker
communicates with the running agent, and how the run ends — normally, by cancellation, or
by failure.

## What the package gives the worker

`@aliaksandrzh/azh-agents` ships four bins and the definition loader:

| Bin | Role in the container |
|---|---|
| `azh-agents-entry` | The container ENTRYPOINT. Runs the clone prelude (including exporting the profile's credential pointers), then execs the agent process (the bridge). |
| `azh-agents-bridge` | The container CMD. Supervises the agent (Pi in `--mode rpc`, or the stub), maps events, spools and delivers callbacks. |
| `azh-agents-mcp` | The agent's communication MCP server (started BY the agent, not by the worker). |
| `azh-agents-stub` | The pi-RPC-shaped stub agent (scenario levers for testing the pipeline). |

**Agents are not in the package.** The worker owns a definitions directory — one
subdirectory per agent holding `agent.json`, optional `tool-catalog.json` (new tools),
optional `credentials.json` (credential bindings, pointers only), optional `mcp.json`
(extra MCP servers, merged over the generated communication-only file), and the assets
(boot prompt, `settings.json`, `models.json`, `skills/`). See
[`docs/adr/0001-external-agent-definitions.md`](adr/0001-external-agent-definitions.md).

```ts
import { materializeAgentProfile } from "@aliaksandrzh/azh-agents";

// host/dev materialization (image-free): agent.json + tools-catalog.json +
// credentials.json (when any) + prompt + settings + models + skills + mcp.json
materializeAgentProfile("azh-worker", profileDir, { definitionsDir: "./agent-definitions" });
```

## Step 1 — assemble the image

The worker builds the image in two layers (see the README's "Building an agent image"):
the runtime base from the package's `docker/runtime.Dockerfile` — Node + pinned Pi + the
package's bins + the credential helpers — then the agent delta from the definition's own
`Dockerfile` (`FROM ${AGENT_BASE_IMAGE}`) over a staging context holding the materialized
profile. Everything agent-specific comes from the definition, and neither build runs a
package install, so no registry token is needed and none can leak into a layer.

Credential **values** never enter the image. The definition declares bindings
(`{ name, env, target }`); the entry exports the pointers at container start from the
materialized `credentials.json`, and the worker mounts the secret files at the declared
targets when creating the run container.

## Step 2 — start a run

The worker creates a run tree and starts a container from the profile image:

```text
<run-root>/<run-dir>/
├── workspace/          (mounted rw at the bridge's PI_WORKSPACE)
├── session/            (mounted rw at PI_SESSION_DIR — pi's session storage)
├── logs/               (mounted rw at PI_LOGS_DIR — the per-Run log trio)
├── spool/              (mounted rw at PI_SPOOL_DIR — the durable callback spool)
└── input.json          (mounted ro at PI_INPUT_FILE — the run input)
```

The worker injects two env groups (see `src/bridge/config.ts` for the authoritative list):

**Run pointers and identity** — required; a missing value fails the bridge loudly (exit 4):

```text
PI_RUN_ID            the worker's run id (GUID); scopes tool eventIds and terminal ids
PI_SESSION_ID        pi session id; scoped per run — never shared across runs
PI_CALLBACK_BASE_URL the worker's /events endpoint base URL
PI_RUN_TOKEN         the per-run callback token (sent as x-run-token on every delivery)
PI_INPUT_FILE        the run input file in the run tree
PI_WORKSPACE         the agent's checkout/workspace
PI_SESSION_DIR       pi's session directory (mount the session home run's dir for continuation)
PI_LOGS_DIR          the per-Run log trio directory
PI_SPOOL_DIR         the durable callback spool directory
```

**Bridge timings** (the central settings file's `Bridge` group — required positive values):
`BRIDGE_HTTP_DELIVERY_TIMEOUT_SECONDS`, `BRIDGE_RETRY_BACKOFF_SECONDS` (comma list),
`BRIDGE_TERMINAL_RETRY_INTERVAL_SECONDS`, `BRIDGE_EMPTY_SPOOL_POLL_INTERVAL_MS`,
`BRIDGE_RPC_COMMAND_TIMEOUT_MS`, `BRIDGE_STOP_SETTLE_WAIT_MS`, `BRIDGE_STDIN_GRACE_MS`,
`BRIDGE_SIGTERM_GRACE_MS`, `BRIDGE_CHILD_PROCESS_POLL_INTERVAL_MS`,
`BRIDGE_CHILD_PROCESS_WAIT_INTERVAL_MS`, and `PI_MAX_LOG_MB` (the log trio budget).

Image-level env (baked, not per-run): `PI_AGENT_BIN`/`PI_AGENT_ARGS` (the agent process),
`PI_COMPLETION_NUDGES`, `PI_MCP_PROBE_TIMEOUT_SECONDS`, `PI_HEARTBEAT_SECONDS`,
`PI_EVENT_CADENCE_SECONDS`.

The container runs `azh-agents-entry azh-agents-bridge`. The entry's prelude is a
**declared contract** — see [The entry prelude contract](#the-entry-prelude-contract)
below for the clone modes, the env names it reads, the baked paths, and the exit codes.

**Session continuation:** to resume a run, mount the same session directory and pass the
same `PI_SESSION_ID` with a new `PI_RUN_ID` — pi reopens the persisted session and the
agent continues from where it stopped. The workspace may be reused too (retry reuse: the
entry keeps a non-empty workspace untouched).

## The entry prelude contract

`agent-runtime-base` bakes the entry prelude behind `LABEL agent-runtime.entry-contract="1"`.
The label's value is the contract version: a bump means the surface below changed, and a
consumer that verifies the label at build time fails loudly instead of discovering the
change mid-run as `review_source_unavailable`.

**Clone modes** — `clone_mode` is read from the profile manifest
(`/opt/pi-agent/profile/agent.json`; unreadable or absent → `plain`):

| Mode | Prelude |
|---|---|
| `none` | none — the stub proves the pipeline without credentials |
| `plain` | clone the repository's default branch into `/workspace` |
| `branch-continue` | clone `GIT_CLONE_BRANCH`, set the commit identity, persist the credential helper for pushes |
| `pinned-review` | read-only review checkout: `--no-checkout` clone, fetch the pinned head (`refs/pull/<n>/head` with a fallback to `REVIEW_HEAD_SHA`), verify the SHA, derive the review base via merge-base, write `.review/diff.patch`, make the tree read-only |

**Run env the entry reads:**

| Env | Mode | Meaning |
|---|---|---|
| `GIT_CLONE_REPO` | all clone modes | `<owner>/<repo>`; absent → the prelude does nothing (stub-style passthrough) |
| `GIT_CLONE_TOKEN_FILE` | all clone modes | the host-managed token file path; absent or empty → the entry refuses (exit 1) whenever a clone is required |
| `GIT_CLONE_BRANCH` | branch-continue | required (exit 1) |
| `GIT_AUTHOR_NAME` / `GIT_AUTHOR_EMAIL` | branch-continue | required commit identity (exit 1) |
| `REVIEW_HEAD_SHA` | pinned-review | required (exit 1) |
| `REVIEW_PR_NUMBER` | pinned-review | optional; absent → the fetch falls back to the raw SHA |
| `GIT_DEFAULT_BRANCH` | pinned-review | required — the review base derives locally via merge-base (exit 1) |

**Baked paths:**

| Path | Role |
|---|---|
| `/workspace` | the clone target; plain/branch-continue keep a non-empty workspace (retry reuse), pinned-review refuses it (exit 70) |
| `/workspace/.review/diff.patch` | the review diff written by `pinned-review` |
| `/opt/pi-agent/profile/agent.json` | the manifest the entry reads `clone_mode` from |
| `/usr/local/bin/git-credential-pat-file` | the git credential helper answering from `GIT_CLONE_TOKEN_FILE` |
| `/run/secrets/auth.json` | copied to the profile directory when present, before the child execs |

**Auth posture:** git authenticates through the credential helper passed inline to the
clone (`-c credential.helper=...`); the token never enters any remote URL, argv, env var,
git config value, or image layer. `branch-continue` and `pinned-review` persist the
helper in the repo config — the coder push and the PR-head fetch authenticate from the
token file pointer. Fork code is untrusted: nothing from the checkout is executed.

**Exit codes:** the child's exit code passes through (a fatal signal is re-raised); the
prelude itself exits `1` for wiring failures (missing required env/token, no command, git
failure), `70` for the workspace-reuse refusal, `75` for
`review_source_unavailable`/`fix_branch_unavailable`, and `78` for an unknown
`clone_mode`.

## Step 3 — the task prompt

The bridge reads `PI_INPUT_FILE` (up to 30 attempts, 1 s apart — the worker may still be
writing it when the container starts) and renders the ONE task prompt from the run input
pointers (`owner`, `repo`, `itemNumber`, `prNumber`, `command`, `profile`, `agentBranch`,
`defaultBranch`, `reviewHeadSha` — absent pointers are skipped; the renderer invents
nothing). If the profile manifest declares `initial_prompt`, its file content is prepended.

Before the prompt, the bridge probes pi's `/mcp` status. A failed MCP server fails the run
immediately with `mcp_unavailable` (carrying pi's full failure reason) — before any work
is done.

## Step 4 — communicate with a running agent

The agent communicates ONLY through its seven communication tools (the profile manifest's
`tools`, all declared in the package's catalog). The agent posts user-visible content
itself (`gh`); the signals park, label and settle:

```text
request_clarification(commentUrl?)   escalation — the flow parks until a user /resume
request_decision(commentUrl?)        escalation — the spec-approval gate
report_blocker(commentUrl?)          escalation
report_env_issue(commentUrl?)        escalation
report_progress(status)              ack — grilling / writing-spec / implementing / verifying / delivered
report_pr_creation(prUrl)            ack — the PR the agent created itself
report_completion()                  completion — the MANDATORY final call of every Run
```

The worker's side of the wire is one HTTP surface — `POST {PI_CALLBACK_BASE_URL}/events`
with header `x-run-token: <PI_RUN_TOKEN>` and body `{ route, body }` (the byte-precise
declaration lives in [The events wire contract](#the-events-wire-contract) below):

| Route | What arrives | Delivery semantics |
|---|---|---|
| `heartbeat` | `{ eventId, occurredAt }` — coalesced to the latest value | retryable backoff, may be dropped behind newer beats |
| `events` | opaque RunEvents (`agent_started`, `turn_started`, `assistant_output`, `tool_started`, `tool_progress`, `tool_completed`, `turn_completed`, `agent_settled`, `permission_blocked`) — ONLY the types in the profile's `forward_progress_events` | retried on the backoff list, parked (`.rejected`) after exhaustion |
| `tool` | one callback per observed, error-free call of a manifest tool: `eventId: "<runId>-tool-<callId>"`, `toolName`, `args` | deterministic eventId — restart redelivery repeats it verbatim; dedup at ingestion |
| `completed` | terminal: `result.summary` (last assistant output), `result.branch`, `result.commitSha` (git facts), `sessionFilePath` | retried forever on its own interval; a 4xx rejection triggers the `failed` fallback carrying the API's code |
| `failed` | terminal: `error: { code, message }` | retried forever |
| `cancelled` | terminal: `reason` | retried forever; a 409/403 (already terminal) is accepted as done |

Every body carries `sessionId` — the worker's callback guard settles nothing that does not
name this run's session. A 2xx response means "persisted"; the bridge then removes the
entry from the spool. A delivered terminal writes `.terminal-delivered` in the spool dir
(idempotent restart: a bridge restart with the marker present does nothing and exits 0).

**Restart semantics:** the spool is the source of truth. If the container dies mid-run,
the worker restarts it with the SAME run tree — the backlog redelivers verbatim (same
eventIds), the run re-executes, and dedup happens at ingestion.

## The events wire contract

`agent-runtime-base` bakes the bridge's sender behind `LABEL agent-runtime.wire="1"`.
The label's value is the contract version: a bump means the surface below changed, and a
consumer that verifies the label at build time fails loudly instead of discovering the
change mid-run as failed deliveries. The contract — what the bridge sends and what
`createAgentEventsListener` answers:

**Endpoint and auth:** `POST {PI_CALLBACK_BASE_URL}/events`, header
`x-run-token: <PI_RUN_TOKEN>` on every delivery. The worker's `authorize` callback owns
the decision — an authorize failure or a falsy answer is `403`.

**Envelope:** a JSON object `{ route, body }`; every route's body carries `sessionId` —
the worker settles nothing that does not name this run's session.

**Routes and body shapes:**

| Route | Body (beyond `sessionId`) | Shape source |
|---|---|---|
| `heartbeat` | `occurredAt` | coalesced to the latest value |
| `events` | `eventId`, `type`, `occurredAt`, `payload` (object) | `RunEventBody` — only the types in the profile's `forward_progress_events` |
| `tool` | `eventId`, `occurredAt`, `toolName`, `args` (object) | one callback per observed, error-free manifest-tool call |
| `completed` | `eventId`, `occurredAt`, `sessionFilePath?`, `result?: { summary, branch, commitSha }` | terminal — after a confirmed completion |
| `failed` | `eventId`, `occurredAt`, `error: { code, message }` | terminal |
| `cancelled` | `eventId`, `occurredAt`, `reason` | terminal |

**Status codes (listener → bridge):**

| Status | Meaning | Bridge's reaction |
|---|---|---|
| `200` | persisted (the worker's `onAgentEvent` resolved) | spool entry removed |
| `404` | wrong method or URL (only `POST /events` exists) | non-retryable → parked |
| `403` | unauthorized — missing/bad `x-run-token` or the `authorize` callback failed | non-retryable → parked |
| `400` | malformed JSON or a wire-shape violation | non-retryable → parked |
| `500` | the worker's `onAgentEvent` rejected | retryable |

**Delivery semantics:** a parked (non-retryable) spool entry stays on disk as
`<name>.rejected` for operator follow-up. `408`, `429`, `5xx` and network failures retry
on the backoff list; terminal routes (`completed`/`failed`/`cancelled`) retry forever on
their own interval — a 409/403 on `cancelled` (already terminal) is accepted as done.
Guarantees: at-least-once, in per-Run arrival order, deterministic eventIds where
restarts redeliver verbatim (`<runId>-tool-<callId>`); dedup belongs to the consumer.

## Step 5 — the completion mandate

The bridge verifies the ONE mandate against the OBSERVED event stream: `report_completion`
must have an error-free completed execution — the agent never self-reports. After every
`agent_settled` without it, the bridge nudges the agent back into the same RPC session,
at most `PI_COMPLETION_NUDGES` times, then fails the run with `outcome_missing`. A
permission-denied `report_completion` fails immediately with
`required_permission_denied`. The `completed` terminal is delivered only after a confirmed
completion and a zero agent exit code.

## Stopping a run

The worker stops the container on `run_stop_requested` (docker/incus stop → SIGTERM to
PID 1 → the bridge). The stop path owns the terminal: `clear_queue` → `abort` →
`abort_bash` → settle wait → stdin close → SIGTERM → SIGKILL → child-tree verification,
then the terminal `cancelled` callback with `reason: "container stopped"`. No `completed`
is ever posted around a stop. The run ends when the worker's endpoint acks the terminal.

## Failure codes

| Code | Meaning |
|---|---|
| `mcp_unavailable` | the agent's MCP servers failed to start (pi `/mcp` status in the message) |
| `outcome_missing` | the completion tool was never confirmed (nudges exhausted or agent exited) |
| `required_permission_denied` | the completion tool was denied by the permission policy |
| `runtime_failure` | launch/probe/delivery failures, non-zero agent exit — message carries the cause |

Exit codes: `0` normal end (terminal acked), `4` wiring/env failure or crash,
`5` a spooled callback was parked as permanently rejected (operator follow-up required —
the entry stays in the spool as `<name>.rejected`).

## Testing the worker against the package without real agents

The stub profile speaks the canonical pi-RPC protocol with deterministic scenario levers —
the whole delivery pipeline is testable end to end without credentials or model calls:

```text
STUB_BEHAVIOR=succeed | no_completion | escalate | bad_payload | fail | hang
             | never_start | permission_denied | mcp_failed | worker_loop
STUB_STAY_ALIVE=true|false   keep the process alive to answer nudge prompts
STUB_SPEC_APPROVAL=true|false simulate the azh-worker profile's require_spec_approval gate
```

`worker_loop` scripts the full azh-worker delivery loop across continuation Runs
(clarify → spec + decision gate → implement), reading its stage from the persisted session
file — the same way the real agent resumes.

## Package reference

- `README.md` — package overview, exports, development and publishing
- `src/bridge/config.ts` — the authoritative env contract
- `src/bridge/run-bridge.ts` — the delivery/retry/terminal semantics implemented
- `src/mcp/schemas.ts` — the communication tool catalog and payload schemas
- `tests/integration/` — executable examples of every contract above
