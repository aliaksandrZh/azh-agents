import { afterAll, describe, expect, it } from "vitest";
import { createDockerClient, type DockerClient } from "@aliaksandrzh/azh-ts-docker";
import { provisionAgentImage } from "../../src/provision/provision.ts";
import { dockerImageBuilder } from "../../src/provision/docker.ts";
import { join } from "node:path";

const DEFINITIONS = join(import.meta.dirname, "..", "fixtures", "definitions");
const TAG = "azh-worker:provision-integration";

describe("provisionAgentImage integration (real Docker daemon)", () => {
  let docker: DockerClient;
  let imageId: string | null = null;

  it("builds the azh-worker image from its definition and returns the image id", async () => {
    docker = createDockerClient({ mode: "cli", executable: "docker" });
    imageId = await provisionAgentImage(dockerImageBuilder(docker), {
      name: "azh-worker",
      definitionsDir: DEFINITIONS,
      tag: TAG,
      buildArgs: { NODE_IMAGE: "node:26-slim", PI_VERSION: "1.6.0" },
    });
    expect(imageId).toMatch(/^sha256:[0-9a-f]{64}$/);
  }, 900_000);

  it("the image exists on the daemon and is cleaned up afterwards", async () => {
    expect(imageId).not.toBeNull();
    const images = await docker.listImages({ name: new RegExp(`^${TAG}$`) });
    expect(images).toHaveLength(1);
    expect(images[0]!.id).toBe(imageId);
  });

  afterAll(async () => {
    if (imageId !== null) {
      await docker.deleteImage(TAG, { force: true });
    }
  });
});
