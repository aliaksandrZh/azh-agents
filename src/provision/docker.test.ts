import { describe, expect, it } from "vitest";
import { DockerClientStub } from "@aliaksandrzh/azh-ts-docker/stub";
import { dockerImageBuilder } from "./docker.ts";

describe("dockerImageBuilder", () => {
  it("translates the port onto the vendor client: build, then look the id up", async () => {
    const stub = new DockerClientStub();
    const builder = dockerImageBuilder(stub);
    await builder.buildImage({
      contextPath: "/tmp/ctx",
      tag: "azh-worker:test",
      dockerfile: "docker/runtime.Dockerfile",
      buildArgs: {},
    });
    expect(await builder.imageId("azh-worker:test")).not.toBeNull();
  });

  it("an absent image has no id", async () => {
    const builder = dockerImageBuilder(new DockerClientStub());
    expect(await builder.imageId("azh-worker:absent")).toBeNull();
  });

  it("build failures surface as vendor DockerErrors", async () => {
    const stub = new DockerClientStub();
    stub.failBuild("base image missing");
    const builder = dockerImageBuilder(stub);
    await expect(
      builder.buildImage({ contextPath: "/tmp/ctx", tag: "x", dockerfile: "docker/runtime.Dockerfile", buildArgs: {} }),
    ).rejects.toThrow(/base image missing/);
  });
});
