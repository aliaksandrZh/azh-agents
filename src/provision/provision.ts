import { cpSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { loadDefinition, materializeProfile } from "../agents/definitions.ts";
import type { AgentProfile, CredentialBinding } from "../agents/profile.ts";

/**
 * Provisioning builds an agent's image from its Agent Definition in two layers:
 * the runtime base (one image per package build — pinned pi, bundled dist, bins,
 * credential helpers) and the agent delta on top of it (the materialized profile
 * only). The agent's Dockerfile lives inside its definition directory; the base
 * image reference is supplied by the provisioner, so agent authors never name it.
 * The images' internal layout is not a public contract; the use case owns it.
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
  /** Amend the agent's build context last (extra files, layers, tooling). */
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
  /** Extra docker build args for the agent build, passed through verbatim. The
   * runtime base reference (AGENT_BASE_IMAGE) is always supplied by the provisioner. */
  buildArgs?: Record<string, string>;
  /** Where the runtime comes from: the bundled dist/, package.json and
   * docker/ (runtime.Dockerfile + credential helpers). Defaults to the package root;
   * tests inject a fixture runtime so the unit lane needs no build. */
  runtimeRoot?: string;
  hooks?: ProvisionHooks;
}

const AGENT_RUNTIME_IMAGE = "agent-runtime:base";

export async function provisionAgentImage(builder: ImageBuilder, options: ProvisionOptions): Promise<string> {
  const hooks = options.hooks ?? {};
  const definition = loadDefinition(options.name, options.definitionsDir);
  hooks.onValidated?.(definition);
  const runtimeRoot = options.runtimeRoot ?? packageRootDir();

  const baseContext = stagingContext();
  try {
    copyAgentRuntime(baseContext.path, runtimeRoot);
    await builder.buildImage({
      contextPath: baseContext.path,
      tag: AGENT_RUNTIME_IMAGE,
      dockerfile: "docker/runtime.Dockerfile",
      buildArgs: {},
    });
  } finally {
    rmSync(baseContext.path, { recursive: true, force: true });
  }

  const context = stagingContext();
  try {
    materializeProfile(definition, join(context.path, "profile"));
    cpSync(join(definition.sourceDir, "Dockerfile"), join(context.path, "Dockerfile"));
    hooks.onProvisionCredentials?.(context, definition.credentials);
    hooks.onContext?.(context);

    await builder.buildImage({
      contextPath: context.path,
      tag: options.tag,
      dockerfile: "Dockerfile",
      buildArgs: { ...options.buildArgs, AGENT_BASE_IMAGE: AGENT_RUNTIME_IMAGE },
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

/** Copies the runtime the base image bakes: the self-contained bundled dist,
 * package.json (bin lookup) and the credential helpers. No pnpm install runs inside
 * the build, so no npm token is needed and none can leak into a layer. */
function copyAgentRuntime(contextPath: string, runtimeRoot: string): void {
  for (const entry of ["dist", "package.json"]) {
    cpSync(join(runtimeRoot, entry), join(contextPath, entry), { recursive: true });
  }
  cpSync(join(runtimeRoot, "docker", "runtime.Dockerfile"), join(contextPath, "docker", "runtime.Dockerfile"));
  cpSync(join(runtimeRoot, "docker", "helpers"), join(contextPath, "docker", "helpers"), { recursive: true });
}

function packageRootDir(): string {
  return fileURLToPath(new URL("../..", import.meta.url));
}
