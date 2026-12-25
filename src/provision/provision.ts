import { cpSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { loadDefinition, materializeProfile } from "../agents/definitions.ts";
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
  /** Extra docker build args, passed through verbatim. The Dockerfile owns its
   * defaults; only an explicit override needs to travel here. */
  buildArgs?: Record<string, string>;
  /** Where the runtime assets come from: the bundled dist/, package.json and
   * docker/ (agent.Dockerfile + credential helpers). Defaults to the package root;
   * tests inject a fixture runtime so the unit lane needs no build. */
  runtimeRoot?: string;
  hooks?: ProvisionHooks;
}

export async function provisionAgentImage(builder: ImageBuilder, options: ProvisionOptions): Promise<string> {
  const hooks = options.hooks ?? {};
  const definition = loadDefinition(options.name, options.definitionsDir);
  hooks.onValidated?.(definition);

  const context = stagingContext();
  try {
    materializeProfile(definition, join(context.path, "profile"));
    const runtimeRoot = options.runtimeRoot ?? packageRootDir();
    copyAgentRuntime(context.path, runtimeRoot);
    copyAgentDockerfile(context.path, runtimeRoot);
    hooks.onProvisionCredentials?.(context, definition.credentials);
    hooks.onContext?.(context);

    await builder.buildImage({
      contextPath: context.path,
      tag: options.tag,
      dockerfile: "docker/agent.Dockerfile",
      buildArgs: options.buildArgs ?? {},
    });
    const imageId = await builder.imageId(options.tag);
    if (imageId === null) {
      throw new Error(`provisioning '${options.name}': image '${options.tag}' not found after build`);
    }
    return imageId;
  } finally {
    rmSync(context.path, { recursive: true, force: true });
  }
}

function stagingContext(): BuildContext {
  const path = mkdtempSync(join(tmpdir(), "azh-provision-"));
  mkdirSync(join(path, "docker"), { recursive: true });
  return {
    path,
    addFile(relativePath: string, content: string): void {
      const target = join(path, relativePath);
      mkdirSync(dirname(target), { recursive: true });
      writeFileSync(target, content);
    },
    addDirectory(sourcePath: string, relativeTarget: string): void {
      const target = join(path, relativeTarget);
      mkdirSync(dirname(target), { recursive: true });
      cpSync(sourcePath, target, { recursive: true });
    },
  };
}

/** Copies the built runtime (bundled dist, package.json, credential helpers) into
 * the context. The dist is self-contained, so no node_modules copy — and no pnpm
 * install inside the build, so no npm token is needed and none can leak: the image
 * carries no registry credentials at all. */
function copyAgentRuntime(contextPath: string, runtimeRoot: string): void {
  for (const entry of ["dist", "package.json"]) {
    cpSync(join(runtimeRoot, entry), join(contextPath, entry), { recursive: true });
  }
  cpSync(join(runtimeRoot, "docker", "helpers"), join(contextPath, "docker", "helpers"), { recursive: true });
}

function copyAgentDockerfile(contextPath: string, runtimeRoot: string): void {
  cpSync(join(runtimeRoot, "docker", "agent.Dockerfile"), join(contextPath, "docker", "agent.Dockerfile"));
}

function packageRootDir(): string {
  return fileURLToPath(new URL("../..", import.meta.url));
}
