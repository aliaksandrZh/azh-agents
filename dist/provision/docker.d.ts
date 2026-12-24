import type { IDockerClient } from "@aliaksandrzh/azh-ts-docker";
import type { ImageBuilder } from "./provision.ts";
/**
 * The Docker adapter: translates the vendor client into the ImageBuilder port the
 * provisioning use case owns. Kept at the edge so the use case stays vendor-free.
 */
export declare function dockerImageBuilder(docker: IDockerClient): ImageBuilder;
