import { cpSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { loadDefinition, materializeProfile } from "../agents/definitions.js";
export async function provisionAgentImage(builder, options) {
    const hooks = options.hooks ?? {};
    const definition = loadDefinition(options.name, options.definitionsDir);
    hooks.onValidated?.(definition);
    const context = stagingContext();
    try {
        materializeProfile(definition, join(context.path, "profile"));
        copyAgentRuntime(context.path);
        copyAgentDockerfile(context.path);
        hooks.onProvisionCredentials?.(context, definition.credentials);
        hooks.onContext?.(context);
        await builder.buildImage({
            contextPath: context.path,
            tag: options.tag,
            dockerfile: "docker/agent.Dockerfile",
            buildArgs: { NODE_IMAGE: options.nodeImage, PI_VERSION: options.piVersion },
        });
        const imageId = await builder.imageId(options.tag);
        if (imageId === null) {
            throw new Error(`provisioning '${options.name}': image '${options.tag}' not found after build`);
        }
        return imageId;
    }
    finally {
        rmSync(context.path, { recursive: true, force: true });
    }
}
function stagingContext() {
    const path = mkdtempSync(join(tmpdir(), "azh-provision-"));
    mkdirSync(join(path, "docker"), { recursive: true });
    return {
        path,
        addFile(relativePath, content) {
            const target = join(path, relativePath);
            mkdirSync(dirname(target), { recursive: true });
            writeFileSync(target, content);
        },
        addDirectory(sourcePath, relativeTarget) {
            const target = join(path, relativeTarget);
            mkdirSync(dirname(target), { recursive: true });
            cpSync(sourcePath, target, { recursive: true });
        },
    };
}
/** Copies the built runtime (dist, node_modules, package.json, credential helpers)
 * into the context. No pnpm install runs inside the build, so no npm token is needed
 * — and none can leak: the image carries no registry credentials at all. */
function copyAgentRuntime(contextPath) {
    const packageRoot = packageRootDir();
    for (const entry of ["dist", "node_modules", "package.json"]) {
        cpSync(join(packageRoot, entry), join(contextPath, entry), { recursive: true });
    }
    cpSync(join(packageRoot, "docker", "helpers"), join(contextPath, "docker", "helpers"), { recursive: true });
}
function copyAgentDockerfile(contextPath) {
    cpSync(join(packageRootDir(), "docker", "agent.Dockerfile"), join(contextPath, "docker", "agent.Dockerfile"));
}
function packageRootDir() {
    return fileURLToPath(new URL("../..", import.meta.url));
}
