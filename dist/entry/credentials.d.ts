export interface CredentialBinding {
    name: string;
    env: string;
    target: string;
}
/**
 * Exports a profile's credential bindings as pointer envs: each binding's env var
 * points at its target file. Values are never here — the target files are
 * runtime-mounted secrets. A missing credentials.json means no bindings and is not
 * an error; a malformed one warns so the operator sees why a credential helper
 * comes up empty.
 */
export declare function exportCredentialPointers(profileDir: string, env: Record<string, string>, warn: (line: string) => void): void;
