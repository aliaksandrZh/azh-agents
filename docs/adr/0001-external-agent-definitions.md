# ADR 0001 — Agents are defined outside the package

**Status:** accepted · **Date:** 2026-12-24 · **Decided during:** PR #1 rework

## Context

Through PR #1 the agent runtime became a TypeScript package (`@aliaksandrzh/azh-agents`)
with the agent data compiled in: profiles as TS manifests (`src/agents/*/manifest.ts`),
assets (`skills/`, `settings.json`, `models.json`, boot prompt) copied by
`materializeAgentProfile()`, and per-agent Dockerfiles baking each profile into an image
at build time. Defining a new agent meant forking this repository.

Consumers (the worker repos) need to define, version and evolve their own agents —
skills, tools, models, pi settings, credentials — independently of the runtime's release
cadence. The runtime should ship machinery; agents should be its configuration.

## Decision

1. **The Agent Definition directory is the boundary.** An agent is fully specified by a
   directory: `agent.json` (manifest), optional `tool-catalog.json` (extension), optional
   `credentials.json` (bindings only), plus assets (`skills/`, `settings.json`,
   `models.json`, boot prompt). The package consumes only this format.
2. **No built-in agent profiles.** The compiled registry is gone; `materializeAgentProfile`
   resolves agents exclusively from a consumer-supplied `definitionsDir`. The stub
   process remains only as an unregistered test fixture.
3. **Validation uses `azh-ts-toolkit`** (`read`/`validate`) — no zod. Definitions are
   validated with named, actionable errors before any materialization or build.
4. **The tool catalog is extensible.** Consumers may declare new communication tools via
   `tool-catalog.json` (add-only; conflicts with the compiled default catalog are
   rejected). The merged catalog is materialized into the profile; the MCP server and
   bridge route policy load it file-first, falling back to the compiled catalog.
5. **Provisioning is a package subpath** (`azh-agents/provision`, TS-only — no bin):
   scan → validate → materialize into a build context → hooks → `docker build` → image
   id. It depends on `azh-ts-docker` for the Docker client. Hooks: `onValidated`,
   `onContext` (amend build context), `onProvisionCredentials` (bake non-secret pointers
   only). The provisioning API exposes no `targetDir`: the image's internal layout is not
   a contract.
6. **One parameterized agent Dockerfile** ships with the package. Per-agent Dockerfiles
   are deleted; everything agent-specific comes from the Agent Definition.
7. **No tokens in images — ever.** The build bakes non-secret pointers only (as today's
   `GIT_CLONE_TOKEN_FILE=/run/secrets/...` pattern, including the same-layer `rm` of
   `.npmrc`). Credential values reach the container at runtime via binds/env, guided by
   the definition's credential bindings.

## Alternatives considered

- **Separate definitions repo fetched at build time** — more reviewable and versioned,
  but adds a repository artifact and a fetch pipeline for data that is already naturally
  local to each consumer. The definition-directory contract keeps this door open: a
  definitions repo is just a `definitionsDir` delivered differently.
- **Config service/API** — rejected: the most machinery for the least current need.
- **Keep profiles in-repo** — rejected: defining an agent would mean forking the runtime.

## Consequences

- `AGENTS` and the built-in `azh-worker` profile disappear; this repo's integration tests
  build `azh-worker` from a test-fixture definition directory, which also documents the
  format.
- Consumers gain a typed provisioning path (`provisionAgentImage(docker, …)`) and lose
  the bespoke `docker/*.Dockerfile` recipes.
- The old deploy recipes referencing `_runtime`-era and per-agent Dockerfiles are dead;
  `docs/worker-integration.md` describes the cutover to the provisioning flow.
- Image reproducibility now depends on pinned consumer definitions; the provisioner
  validates before building so an invalid definition fails before Docker runs.
