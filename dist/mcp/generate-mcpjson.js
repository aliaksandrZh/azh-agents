#!/usr/bin/env node
import { readFileSync, writeFileSync } from "node:fs";
import { generateMcpJson } from "./mcpjson.js";
function fail(message) {
    console.error(`generate-mcpjson: ${message}`);
    process.exit(1);
}
const argv = process.argv.slice(2);
const manifestPath = argv.find((a) => !a.startsWith("-"));
if (!manifestPath)
    fail("usage: generate-mcpjson <agent.json> [-o mcp.json] [--bundle p] [--manifest-arg p]");
const opt = (flag) => {
    const i = argv.indexOf(flag);
    return i === -1 ? undefined : argv[i + 1];
};
let manifest;
try {
    manifest = JSON.parse(readFileSync(manifestPath, "utf8"));
}
catch (error) {
    fail(`cannot read manifest ${manifestPath}: ${error.message}`);
}
let json;
try {
    json = generateMcpJson(manifest, {
        bundle: opt("--bundle"),
        manifestArg: opt("--manifest-arg"),
    });
}
catch (error) {
    fail(error.message);
}
const out = opt("-o");
const text = JSON.stringify(json, null, 2) + "\n";
if (out)
    writeFileSync(out, text);
else
    process.stdout.write(text);
