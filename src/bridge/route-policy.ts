import { communicationTools, type ToolCatalog } from "../tools/catalog.ts";

export interface RoutePolicy {
  forwardEvents: Set<string>;
  routeTools: Set<string>;
  initialPrompt: string;
}

export interface AgentManifest {
  forward_progress_events?: unknown;
  tools?: unknown;
  initial_prompt?: unknown;
  [key: string]: unknown;
}

const compiledCommunicationNames = new Set(communicationTools().map(([name]) => name));

const stringSet = (value: unknown): Set<string> =>
  new Set(Array.isArray(value) ? value.filter((entry): entry is string => typeof entry === "string") : []);

/**
 * The bridge's two startup knobs from the agent profile manifest:
 * `forward_progress_events` — the route-`events` forward allow-list (empty/missing/invalid
 * forwards nothing), and `tools` — the route-`tool` wire intersected with the communication
 * vocabulary of the tool catalog — the merged catalog when one is supplied (the
 * materialized profile's tools-catalog.json), the compiled default otherwise.
 * `initial_prompt` is the profile's boot-instructions file, sent as the head of the
 * ONE task prompt; absent/empty/unreadable → the pointers-only prompt goes out
 * unchanged. An unreadable boot file warns and continues.
 */
export function resolveRoutePolicy(
  manifest: AgentManifest | null,
  readBootFile: (path: string) => string,
  warn: (line: string) => void,
  catalog?: ToolCatalog,
): RoutePolicy {
  if (!manifest || typeof manifest !== "object")
    return { forwardEvents: new Set(), routeTools: new Set(), initialPrompt: "" };
  const communicationNames = catalog
    ? new Set(Object.keys(catalog.tools))
    : compiledCommunicationNames;
  const listedTools = stringSet(manifest.tools);
  const routeTools = new Set([...listedTools].filter((name) => communicationNames.has(name)));
  let initialPrompt = "";
  const bootPath = manifest.initial_prompt;
  if (typeof bootPath === "string" && bootPath.trim().length > 0) {
    try {
      initialPrompt = readBootFile(bootPath).trim();
    } catch (error) {
      warn(`bridge: initial_prompt file unreadable (${bootPath}): ${(error as Error)?.message ?? error}\n`);
    }
  }
  return {
    forwardEvents: stringSet(manifest.forward_progress_events),
    routeTools,
    initialPrompt,
  };
}
