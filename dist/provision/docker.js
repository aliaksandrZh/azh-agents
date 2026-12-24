/**
 * The Docker adapter: translates the vendor client into the ImageBuilder port the
 * provisioning use case owns. Kept at the edge so the use case stays vendor-free.
 */
export function dockerImageBuilder(docker) {
    return {
        async buildImage(options) {
            await docker.buildImage(options);
        },
        async imageId(reference) {
            const escaped = reference.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
            const [image] = await docker.listImages({ name: new RegExp(`^${escaped}$`) });
            return image?.id ?? null;
        },
    };
}
