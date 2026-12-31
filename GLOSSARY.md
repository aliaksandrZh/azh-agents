# Glossary

The shared language of azh-agents. Terms are implementation-free by design: they name
concepts, not files, functions or schemas.

---

## Agent

A worker that consumes an Agent Definition and runs under the azh-agents runtime
(bridge, communication channel, entry). The runtime ships no agents; every Agent is
defined outside this package.

## Agent Definition

The complete, self-contained specification of one Agent, owned by the consumer of this
package: manifest, boot prompt, pi settings, models, skills, tool extensions, extra MCP
servers and credential bindings. An Agent Definition is data, never code, and never
contains secret values.

## Definition Directory

The on-disk home of the Agent Definitions available to a consumer: one directory per
Agent. The single input a consumer configures to say "these are my agents".

## Entry Prelude

The clone-and-prepare phase the container ENTRYPOINT runs before the agent process
execs: resolving the clone mode, exporting credential pointers, preparing the workspace
per the mode. Its consumer-facing surface is declared as the Entry Prelude Contract
(clone modes, env names, baked paths, exit codes), versioned by a base-image label.

## Materialization

The act of producing a Materialized Profile from an Agent Definition: validation,
catalog merge, and writing the runtime-ready profile files. The low-level operation the
runtime builds on.

## Materialized Profile

The runtime-facing output of Materialization: the profile directory as the bridge, MCP
server and entry consume it, including the merged tool catalog and the merged mcp.json
(the generated communication entry plus the definition's extra servers). The internal
layout of an image is not part of any public contract.

## Tool Catalog

The set of communication tools the runtime understands, with each tool's kind
(escalation, completion, ack), description and argument fields. The default Tool
Catalog is compiled into the package; a consumer may extend it.

## Tool Catalog Extension

Consumer-declared tools that are not in the default Tool Catalog, expressed in the
Agent Definition. Extensions may only add; a name that conflicts with the default
catalog is rejected at Materialization.

## Merged Tool Catalog

The default Tool Catalog plus the consumer's Tool Catalog Extension. What the runtime
actually serves (MCP) and routes (bridge) at execution time.

## Credential Binding

A declared, non-secret association inside an Agent Definition: a credential name, the
environment variable that exposes it, and the file target it points at. Bindings carry
pointers, never values.

## Events Wire Contract

The declared HTTP surface between the Bridge (sender) and the worker's listener
(receiver): endpoint, auth header, the `{ route, body }` envelope, per-route body
shapes, status codes, and delivery/retry semantics. Versioned by a base-image label so
a runtime bump that changes the surface fails at build verification, not mid-run.

