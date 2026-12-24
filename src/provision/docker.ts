import type { IDockerClient } from "@aliaksandrzh/azh-ts-docker";
import type { ImageBuilder } from "./provision.ts";

/**
 * The Docker adapter: translates the vendor client into the ImageBuilder port the
 * provisioning use case owns. Kept at the edge so the use case stays vendor-free.
 */
export function dockerImageBuilder(docker: IDockerClient): ImageBuilder {
  return {
    async buildImage(options): Promise<void> {
      await docker.buildImage(options);
    },
    async imageId(reference): Promise<string | null> {
      const escaped = reference.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      const [image] = await docker.listImages({ name: new RegExp(`^${escaped}$`) });
      return image?.id ?? null;
    },
  };
}
