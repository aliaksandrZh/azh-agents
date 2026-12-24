import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
/**
 * Exports a profile's credential bindings as pointer envs: each binding's env var
 * points at its target file. Values are never here — the target files are
 * runtime-mounted secrets. A missing credentials.json means no bindings and is not
 * an error; a malformed one warns so the operator sees why a credential helper
 * comes up empty.
 */
export function exportCredentialPointers(profileDir, env, warn) {
    const path = join(profileDir, "credentials.json");
    if (!existsSync(path))
        return;
    let parsed;
    try {
        parsed = JSON.parse(readFileSync(path, "utf8"));
    }
    catch (error) {
        warn(`agent-entry: credentials.json is unreadable — ${error.message}\n`);
        return;
    }
    const bindings = parsed?.bindings;
    if (!Array.isArray(bindings)) {
        warn("agent-entry: credentials.json has no bindings array — no credential pointers exported\n");
        return;
    }
    for (const [index, raw] of bindings.entries()) {
        const binding = raw;
        if (binding === null || typeof binding !== "object" ||
            typeof binding.env !== "string" || binding.env.length === 0 ||
            typeof binding.target !== "string" || binding.target.length === 0) {
            warn(`agent-entry: credentials.json bindings[${index}] is malformed — skipped\n`);
            continue;
        }
        env[binding.env] = binding.target;
    }
}
