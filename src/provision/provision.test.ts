import { describe, expect, it } from "vitest";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { provisionAgentImage, type BuildContext, type ImageBuilder, type ProvisionOptions } from "./provision.ts";
import type { AgentProfile } from "../agents/profile.ts";

const FIXTURES = join(import.meta.dirname, "..", "..", "tests", "fixtures", "definitions");

const CONTEXT_PROBES = [
  "dist/index.js",
  "package.json",
  "docker/helpers/gh-pat-file",
  "profile/agent.json",
  "profile/Dockerfile",
  "Dockerfile",
] as const;

interface RecordedBuild {
  options: { contextPath: string; tag: string; dockerfile: string; buildArgs: Record<string, string> };
  contextEntries: Record<string, boolean>;
  dockerfileContent: string;
}

function fakeBuilder(imageIds: Record<string, string> = {}): ImageBuilder & { builds: RecordedBuild[] } {
  const builds: RecordedBuild[] = [];
  return {
    builds,
    async buildImage(options) {
      const contextEntries = Object.fromEntries(
        CONTEXT_PROBES.map((entry) => [entry, existsSync(join(options.contextPath, entry))]),
      );
      const dockerfileContent = readFileSync(join(options.contextPath, options.dockerfile), "utf8");
      builds.push({ options, contextEntries, dockerfileContent });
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
  mkdirSync(join(root, "docker", "helpers"), { recursive: true });
  writeFileSync(
    join(root, "docker", "runtime.Dockerfile"),
    "FROM node:26-slim\nRUN npm install -g --ignore-scripts \"@earendil-works/pi-coding-agent@1.6.0\"\n",
  );
  writeFileSync(join(root, "docker", "helpers", "gh-pat-file"), "#!/bin/sh\n");
  return root;
}

const baseOptions: ProvisionOptions = {
  name: "azh-worker",
  definitionsDir: FIXTURES,
  tag: "azh-worker:test",
  runtimeRoot: fakeRuntimeRoot(),
};

/** The staging contexts are transient, so evidence must be gathered at build time. */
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
  it("builds the runtime base, then the agent delta on top of it, and returns the image id", async () => {
    const builder = fakeBuilder({ "azh-worker:test": "sha256:abc" });
    const imageId = await provisionAgentImage(builder, baseOptions);
    expect(imageId).toBe("sha256:abc");

    expect(builder.builds).toHaveLength(2);

    const [base, agent] = builder.builds;
    expect(base!.options.tag).toBe("agent-runtime:base");
    expect(base!.options.dockerfile).toBe("docker/runtime.Dockerfile");
    expect(base!.options.buildArgs).toEqual({});
    expect(base!.contextEntries["dist/index.js"]).toBe(true);
    expect(base!.contextEntries["package.json"]).toBe(true);
    expect(base!.contextEntries["docker/helpers/gh-pat-file"]).toBe(true);
    expect(base!.contextEntries["profile/agent.json"]).toBe(false);

    expect(agent!.options.tag).toBe("azh-worker:test");
    expect(agent!.options.dockerfile).toBe("Dockerfile");
    expect(agent!.options.buildArgs).toEqual({ AGENT_BASE_IMAGE: "agent-runtime:base" });
    expect(agent!.contextEntries["profile/agent.json"]).toBe(true);
    expect(agent!.contextEntries["profile/Dockerfile"]).toBe(false);
    expect(agent!.contextEntries["dist/index.js"]).toBe(false);
    expect(agent!.contextEntries["Dockerfile"]).toBe(true);
  });

  it("the agent delta carries no runtime policy — the base reference comes from the provisioner", async () => {
    const builder = fakeBuilder({ "azh-worker:test": "sha256:1" });
    await provisionAgentImage(builder, baseOptions);

    expect(builder.builds[1]!.dockerfileContent).toContain("FROM ${AGENT_BASE_IMAGE}");
    expect(builder.builds[1]!.dockerfileContent).toContain("COPY profile/ /root/.pi/agent/");
    expect(builder.builds[1]!.dockerfileContent).not.toMatch(/pi-coding-agent|node:26-slim/);
    expect(builder.builds[0]!.dockerfileContent).toContain("pi-coding-agent@1.6.0");
    expect(builder.builds[0]!.dockerfileContent).toContain("FROM node:26-slim");
    expect(builder.builds[0]!.dockerfileContent).not.toMatch(/profile/);
  });

  it("passes build args through to the agent build when provided", async () => {
    const builder = fakeBuilder({ "azh-worker:test": "sha256:abc" });
    await provisionAgentImage(builder, { ...baseOptions, buildArgs: { NODE_IMAGE: "node:27-slim" } });
    expect(builder.builds[1]!.options.buildArgs).toEqual({
      NODE_IMAGE: "node:27-slim",
      AGENT_BASE_IMAGE: "agent-runtime:base",
    });
  });

  it("fails with a named error when the image is missing after the build", async () => {
    const error = await provisionAgentImage(fakeBuilder(), baseOptions)
      .then(() => null, (e: Error) => e);
    expect(error?.message).toMatch(/image 'azh-worker:test' not found after build/);
  });

  it("materializes the profile into the agent context before the build", async () => {
    const builder = fakeBuilder({ "azh-worker:test": "sha256:2" });
    let contextState: unknown = null;
    await provisionCapturing(builder, {
      ...baseOptions,
      hooks: {
        onContext: (seen) => {
          contextState = {
            manifest: JSON.parse(readFileSync(join(seen.path, "profile", "agent.json"), "utf8")),
            catalog: JSON.parse(readFileSync(join(seen.path, "profile", "tools-catalog.json"), "utf8")),
            skill: existsSync(join(seen.path, "profile", "skills", "code-review", "SKILL.md")),
          };
        },
      },
    });
    const state = contextState as {
      manifest: { name: string };
      catalog: { tools: Record<string, unknown> };
      skill: boolean;
    };
    expect(state.manifest.name).toBe("azh-worker");
    expect(state.catalog.tools.report_completion).toBeDefined();
    expect(state.skill).toBe(true);
  });

  it("the staging contexts are removed after the builds, success or failure", async () => {
    const builder = fakeBuilder({ "azh-worker:test": "sha256:3" });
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
          context.addFile("broken.file", "BROKEN");
        },
      },
    }).catch(() => undefined);
    expect(existsSync(failedContext)).toBe(false);
  });

  it("a definition without a Dockerfile is invalid", async () => {
    const definitionsDir = mkdtempSync(join(tmpdir(), "agent-no-dockerfile-"));
    try {
      cpSync(join(FIXTURES, "azh-worker"), join(definitionsDir, "azh-worker"), { recursive: true });
      rmSync(join(definitionsDir, "azh-worker", "Dockerfile"));
      const error = await provisionAgentImage(fakeBuilder({ "azh-worker:test": "sha256:4" }), {
        ...baseOptions,
        definitionsDir,
      }).then(() => null, (e: Error) => e);
      expect(error?.message).toMatch(/Dockerfile is missing/);
    } finally {
      rmSync(definitionsDir, { recursive: true, force: true });
    }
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
      const builder = fakeBuilder({ "azh-worker:test": "sha256:5" });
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
