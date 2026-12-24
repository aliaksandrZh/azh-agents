#!/usr/bin/env node
import { chmodSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("..", import.meta.url));
const src = join(root, "src");
const dist = join(root, "dist");

const bins = [
  join(dist, "bridge", "cli.js"),
  join(dist, "mcp", "cli.js"),
  join(dist, "mcp", "generate-mcpjson.js"),
  join(dist, "stub", "cli.js"),
  join(dist, "entry", "cli.js"),
];

for (const bin of bins) {
  chmodSync(bin, 0o755);
}
