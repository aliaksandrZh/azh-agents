import { afterAll, describe, expect, it } from "vitest";
import { createDockerClient, type DockerClient } from "@aliaksandrzh/azh-ts-docker";
import { provisionAgentImage } from "../../src/provision/provision.ts";
import { dockerImageBuilder } from "../../src/provision/docker.ts";
import { spawnSync } from "node:child_process";
import { join } from "node:path";

const DEFINITIONS = join(import.meta.dirname, "..", "fixtures", "definitions");
const TAG = "azh-worker:provision-integration";
const PI_SMOKE = join(import.meta.dirname, "pi-smoke.cjs");

describe("provisionAgentImage integration (real Docker daemon)", () => {
  let docker: DockerClient;
  let imageId: string | null = null;

  it("builds the azh-worker image from its definition and returns the image id", async () => {
    docker = createDockerClient({ mode: "http" });
    imageId = await provisionAgentImage(dockerImageBuilder(docker), {
      name: "azh-worker",
      definitionsDir: DEFINITIONS,
      tag: TAG,
    });
    expect(imageId).toMatch(/^sha256:[0-9a-f]{64}$/);
  }, 900_000);

  it("the image exists on the daemon and is cleaned up afterwards", async () => {
    expect(imageId).not.toBeNull();
    const images = await docker.listImages({ name: new RegExp(`^${TAG}$`) });
    expect(images).toHaveLength(1);
    expect(images[0]!.id).toBe(imageId);
  });

  it("the baked bin symlinks resolve — the stub entry runs instead of tini exec failing", () => {
    const result = spawnSync(
      "docker",
      ["run", "--rm", "--entrypoint", "azh-agents-stub", TAG],
      { encoding: "utf8", timeout: 60_000 },
    );
    const output = `${result.stdout ?? ""}${result.stderr ?? ""}`;
    // 127 is tini's 'exec … failed: No such file or directory' — the broken symlink
    // (azh-agents#13); the stub exits 4 on its own missing-env refusal.
    if (result.status === 127) console.error(output);
    expect(result.status, output).not.toBe(127);
    expect(output).not.toMatch(/No such file or directory/);
  }, 120_000);

  it("the real pi agent runs inside the built image with its profile at the pi default", () => {
    const result = spawnSync(
      "docker",
      ["run", "--rm", "-v", `${PI_SMOKE}:/pi-smoke.cjs:ro`, "--entrypoint", "node", TAG, "/pi-smoke.cjs"],
      { encoding: "utf8", timeout: 120_000 },
    );
    const output = `${result.stdout ?? ""}${result.stderr ?? ""}`;
    if (result.status !== 0) console.error(output);
    expect(result.status, output).toBe(0);
  }, 180_000);

  afterAll(async () => {
    if (imageId !== null) {
      await docker.deleteImage(TAG, { force: true });
    }
  });
});
