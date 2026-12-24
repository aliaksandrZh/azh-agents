#!/usr/bin/env node
import { createInterface } from "node:readline";
import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { handleMessage, registerTools, workspaceGuard } from "./server.js";
import { readToolCatalogFile } from "../tools/catalog-file.js";
import { TOOLS_CATALOG } from "../tools/catalog.js";
import { execGit } from "../bridge/git-commands.js";
import { join, dirname } from "node:path";
import { existsSync } from "node:fs";
function start() {
    const manifestPath = process.argv[2] ?? process.env.AGENT_MANIFEST;
    if (!manifestPath) {
        console.error("usage: node dist/mcp/cli.js <agent.json>   (or env AGENT_MANIFEST)");
        process.exit(1);
    }
    let registered;
    try {
        const guard = process.env.CC_COMPLETION_GUARD
            ? workspaceGuard(process.env.CC_COMPLETION_GUARD, process.env.GIT_DEFAULT_BRANCH, execGit)
            : undefined;
        const manifest = JSON.parse(readFileSync(manifestPath, "utf8"));
        // The merged tool catalog sits beside agent.json in a materialized profile; a
        // bare manifest (tests, tools) runs on the compiled default catalog.
        const catalogPath = join(dirname(manifestPath), "tools-catalog.json");
        const catalog = existsSync(catalogPath)
            ? readToolCatalogFile(catalogPath, "tools-catalog.json")
            : TOOLS_CATALOG;
        registered = registerTools(manifest, guard, catalog);
    }
    catch (error) {
        console.error(`communication-channel: cannot load manifest ${manifestPath}: ${error.message}`);
        process.exit(1);
    }
    createInterface({ input: process.stdin }).on("line", (line) => {
        let message;
        try {
            message = JSON.parse(line);
        }
        catch {
            return;
        }
        if (!message)
            return;
        const result = handleMessage(registered, message);
        if (result === null)
            return;
        if ("__error" in result) {
            const [code, text] = result.__error;
            process.stdout.write(JSON.stringify({
                jsonrpc: "2.0",
                id: message.id,
                error: { code, message: text },
            }) + "\n");
        }
        else {
            process.stdout.write(JSON.stringify({ jsonrpc: "2.0", id: message.id, result }) + "\n");
        }
    });
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href)
    start();
