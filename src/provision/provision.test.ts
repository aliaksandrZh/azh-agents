import { describe, expect, it } from "vitest";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { provisionAgentImage, type BuildContext, type ImageBuilder, type ProvisionOptions } from "./provision.ts";
import type { AgentProfile } from "../agents/profile.ts";

const FIXTURES = join(import.meta.dirname, "..", "..", "tests", "fixtures", "definitions");

interface RecordedBuild {
  contextPath: string;
  tag: string;
  dockerfile: string;
  buildArgs: Record<string, string>;
}

function fakeBuilder(imageIds: Record<string, string> = {}): ImageBuilder & { builds: RecordedBuild[] } {
  const builds: RecordedBuild[] = [];
  return {
    builds,
    async buildImage(options) {
      builds.push(options);
    },
    async imageId(reference) {
      return imageIds[reference] ?? null;
    },
  };
}

/** A minimal fake runtime root — the unit lane must not depend on a real build. */
function fakeRuntimeRoot(): string {
  const root = mkdtempSync(join(tmpdir(), "provision-runtime-"));
  writeFileSync(join(root, "package.json"), JSON.stringify({ name: "fake-runtime" }));
  mkdirSync(join(root, "dist"), { recursive: true });
  writeFileSync(join(root, "dist", "index.js"), "");
  mkdirSync(join(root, "node_modules"), { recursive: true });
  writeFileSync(join(root, "node_modules", ".keep"), "");
  mkdirSync(join(root, "docker", "helpers"), { recursive: true });
  writeFileSync(join(root, "docker", "agent.Dockerfile"), "ARG NODE_IMAGE\nFROM ${NODE_IMAGE}\n");
  writeFileSync(join(root, "docker", "helpers", "gh-pat-file"), "#!/bin/sh\n");
  return root;
}

const baseOptions: ProvisionOptions = {
  name: "azh-worker",
  definitionsDir: FIXTURES,
  tag: "azh-worker:test",
  runtimeRoot: fakeRuntimeRoot(),
};

/** The staging context is transient, so evidence must be gathered at hook time. */
async function provisionCapturing(
  builder: ReturnType<typeof fakeBuilder>,
  options: ProvisionOptions,
): Promise<{ context: BuildContext | null }> {
  const captured: { context: BuildContext | null } = { context: null };
  await provisionAgentImage(builder, {
    ...options,
    hooks: {
      ...options.hooks,
      onContext: (context) => {
        captured.context = context;
        options.hooks?.onContext?.(context);
      },
    },
  });
  return captured;
}

describe("provisionAgentImage", () => {
  it("builds from a staged context and returns the image id", async () => {
    const builder = fakeBuilder({ "azh-worker:test": "sha256:abc" });
    const imageId = await provisionAgentImage(builder, baseOptions);
    expect(imageId).toBe("sha256:abc");
    expect(builder.builds).toHaveLength(1);
    expect(builder.builds[0]!.tag).toBe("azh-worker:test");
    expect(builder.builds[0]!.dockerfile).toBe("docker/agent.Dockerfile");
    expect(builder.builds[0]!.buildArgs).toEqual({});
  });

  it("passes build args through verbatim when provided", async () => {
    const builder = fakeBuilder({ "azh-worker:test": "sha256:abc" });
    await provisionAgentImage(builder, { ...baseOptions, buildArgs: { NODE_IMAGE: "node:27-slim" } });
    expect(builder.builds[0]!.buildArgs).toEqual({ NODE_IMAGE: "node:27-slim" });
  });

  it("fails with a named error when the image is missing after the build", async () => {
    const error = await provisionAgentImage(fakeBuilder(), baseOptions)
      .then(() => null, (e: Error) => e);
    expect(error?.message).toMatch(/image 'azh-worker:test' not found after build/);
  });

  it("materializes the profile, runtime and dockerfile into the context before the build", async () => {
    const builder = fakeBuilder({ "azh-worker:test": "sha256:1" });
    let contextState: unknown = null;
    const { context } = await provisionCapturing(builder, {
      ...baseOptions,
      hooks: {
        onContext: (seen) => {
          const path = seen.path;
          contextState = {
            manifest: JSON.parse(readFileSync(join(path, "profile", "agent.json"), "utf8")),
            catalog: JSON.parse(readFileSync(join(path, "profile", "tools-catalog.json"), "utf8")),
            skill: existsSync(join(path, "profile", "skills", "code-review", "SKILL.md")),
            dockerfile: readFileSync(join(path, "docker", "agent.Dockerfile"), "utf8"),
            runtime: existsSync(join(path, "dist", "index.js")),
            helpers: existsSync(join(path, "docker", "helpers", "gh-pat-file")),
          };
        },
      },
    });
    expect(context).not.toBeNull();
    const state = contextState as {
      manifest: { name: string };
      catalog: { tools: Record<string, unknown> };
      skill: boolean;
      dockerfile: string;
      runtime: boolean;
      helpers: boolean;
    };
    expect(state.manifest.name).toBe("azh-worker");
    expect(state.catalog.tools.report_completion).toBeDefined();
    expect(state.skill).toBe(true);
    expect(state.dockerfile).toContain("FROM ${NODE_IMAGE}");
    expect(state.runtime).toBe(true);
    expect(state.helpers).toBe(true);
  });

  it("the staging context is removed after the build, success or failure", async () => {
    const builder = fakeBuilder({ "azh-worker:test": "sha256:2" });
    let successContext = "";
    await provisionCapturing(builder, {
      ...baseOptions,
      hooks: { onContext: (context) => { successContext = context.path; } },
    });
    expect(existsSync(successContext)).toBe(false);

    let failedContext = "";
    await provisionAgentImage(fakeBuilder(), {
      ...baseOptions,
      hooks: {
        onContext: (context) => {
          failedContext = context.path;
          context.addFile("docker/agent.Dockerfile", "BROKEN");
        },
      },
    }).catch(() => undefined);
    expect(existsSync(failedContext)).toBe(false);
  });

  it("hooks fire in order with the validated definition and its credential bindings", async () => {
    const definitionsDir = mkdtempSync(join(tmpdir(), "agent-creds-"));
    try {
      cpSync(join(FIXTURES, "azh-worker"), join(definitionsDir, "azh-worker"), { recursive: true });
      writeFileSync(join(definitionsDir, "azh-worker", "credentials.json"), JSON.stringify({
        bindings: [{ name: "pat", env: "GIT_CLONE_TOKEN_FILE", target: "/run/secrets/pat.txt" }],
      }));

      const calls: string[] = [];
      let pointers = "";
      const builder = fakeBuilder({ "azh-worker:test": "sha256:3" });
      await provisionAgentImage(builder, {
        ...baseOptions,
        definitionsDir,
        hooks: {
          onValidated: (definition: AgentProfile) => calls.push(`validated:${definition.name}`),
          onProvisionCredentials: (context, bindings) => {
            calls.push(`credentials:${bindings.length}`);
            context.addFile("credential-pointers.txt", bindings.map((b) => `${b.env}=${b.target}`).join("\n"));
          },
          onContext: (context) => {
            calls.push("context");
            pointers = readFileSync(join(context.path, "credential-pointers.txt"), "utf8");
          },
        },
      });
      expect(calls).toEqual(["validated:azh-worker", "credentials:1", "context"]);
      expect(pointers).toBe("GIT_CLONE_TOKEN_FILE=/run/secrets/pat.txt");
    } finally {
      rmSync(definitionsDir, { recursive: true, force: true });
    }
  });

  it("the azh-worker fixture itself carries no secret values", () => {
    expect(readFileSync(join(FIXTURES, "azh-worker", "agent.json"), "utf8")).not.toMatch(/token|secret|password/i);
  });
});
