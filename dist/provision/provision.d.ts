import type { AgentProfile, CredentialBinding } from "../agents/profile.ts";
/**
 * Provisioning builds an agent's image from its Agent Definition:
 * validate → materialize into a build context → hooks → docker build → image id.
 * The image's internal layout is not a public contract, so no target directory is
 * exposed here; the use case owns it.
 */
/** The image-building capability provisioning needs — no more. Implemented by the
 * Docker adapter; the vendor client never leaks into the use case. */
export interface ImageBuilder {
    buildImage(options: {
        contextPath: string;
        tag: string;
        dockerfile: string;
        buildArgs: Record<string, string>;
    }): Promise<void>;
    imageId(reference: string): Promise<string | null>;
}
export interface ProvisionHooks {
    /** Called with the validated definition; inspect or reject it before anything is built. */
    onValidated?(definition: AgentProfile): void;
    /** Bake non-secret credential pointers only. Values must NEVER enter the build:
     * they reach the container at runtime through binds/env. */
    onProvisionCredentials?(context: BuildContext, bindings: CredentialBinding[]): void;
    /** Amend the build context last (extra files, layers, tooling). */
    onContext?(context: BuildContext): void;
}
export interface BuildContext {
    readonly path: string;
    addFile(relativePath: string, content: string): void;
    addDirectory(sourcePath: string, relativeTarget: string): void;
}
export interface ProvisionOptions {
    name: string;
    definitionsDir: string;
    tag: string;
    /** Base image and pinned pi version — both explicit, so images stay reproducible. */
    nodeImage: string;
    piVersion: string;
    hooks?: ProvisionHooks;
}
export declare function provisionAgentImage(builder: ImageBuilder, options: ProvisionOptions): Promise<string>;
