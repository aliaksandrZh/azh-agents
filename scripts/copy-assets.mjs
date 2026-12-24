#!/usr/bin/env node
import { cpSync, readdirSync, statSync, chmodSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("..", import.meta.url));
const src = join(root, "src");
const dist = join(root, "dist");

const isTsFile = (name) => name.endsWith(".ts");
const isAsset = (name) => !isTsFile(name);

function copyAssets(from, to) {
  for (const name of readdirSync(from)) {
    const source = join(from, name);
    const target = join(to, name);
    if (statSync(source).isDirectory()) {
      copyAssets(source, target);
    } else if (isAsset(name)) {
      cpSync(source, target);
    }
  }
}

const bins = [
  join(dist, "bridge", "cli.js"),
  join(dist, "mcp", "cli.js"),
  join(dist, "mcp", "generate-mcpjson.js"),
  join(dist, "stub", "cli.js"),
  join(dist, "entry", "cli.js"),
];

copyAssets(join(src, "agents"), join(dist, "agents"));
for (const bin of bins) {
  chmodSync(bin, 0o755);
}
