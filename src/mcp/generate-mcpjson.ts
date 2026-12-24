#!/usr/bin/env node
import { readFileSync, writeFileSync } from "node:fs";
import { generateMcpJson } from "./mcpjson.ts";

function fail(message: string): never {
  console.error(`generate-mcpjson: ${message}`);
  process.exit(1);
}

const argv = process.argv.slice(2);
const manifestPath = argv.find((a) => !a.startsWith("-"));
if (!manifestPath) fail("usage: generate-mcpjson <agent.json> [-o mcp.json] [--bundle p] [--manifest-arg p]");

const opt = (flag: string): string | undefined => {
  const i = argv.indexOf(flag);
  return i === -1 ? undefined : argv[i + 1];
};

let manifest: unknown;
try {
  manifest = JSON.parse(readFileSync(manifestPath!, "utf8"));
} catch (error) {
  fail(`cannot read manifest ${manifestPath}: ${(error as Error).message}`);
}

let json: ReturnType<typeof generateMcpJson>;
try {
  json = generateMcpJson(manifest, {
    bundle: opt("--bundle"),
    manifestArg: opt("--manifest-arg"),
  });
} catch (error) {
  fail((error as Error).message);
}

const out = opt("-o");
const text = JSON.stringify(json, null, 2) + "\n";
if (out) writeFileSync(out!, text);
else process.stdout.write(text);
