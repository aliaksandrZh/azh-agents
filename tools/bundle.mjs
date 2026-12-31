import { readFile } from "node:fs/promises";
import { build } from "esbuild";

const entries = [
  ["src/index.ts", "dist/index.js"],
  ["src/definitions/index.ts", "dist/definitions/index.js"],
  ["src/bridge/index.ts", "dist/bridge/index.js"],
  ["src/bridge/cli.ts", "dist/bridge/cli.js"],
  ["src/mcp/index.ts", "dist/mcp/index.js"],
  ["src/mcp/cli.ts", "dist/mcp/cli.js"],
  ["src/stub/index.ts", "dist/stub/index.js"],
  ["src/stub/cli.ts", "dist/stub/cli.js"],
  ["src/entry/index.ts", "dist/entry/index.js"],
  ["src/entry/cli.ts", "dist/entry/cli.js"],
];

await Promise.all(
  entries.map(([entryPoint, outfile]) =>
    build({
      entryPoints: [entryPoint],
      outfile,
      bundle: true,
      platform: "node",
      format: "esm",
      target: "node26",
      logLevel: "silent",
    }),
  ),
);

for (const [, outfile] of entries) {
  const code = await readFile(outfile, "utf8");
  const modules = [...code.matchAll(/(?:from|import)\s+"([^"]+)"/g)].map((match) => match[1]);
  const unbundled = modules.filter((module) => !module.startsWith("node:") && !module.startsWith("."));
  if (unbundled.length > 0) {
    console.error(`${outfile}: the bundle must be self-contained — external imports found:
  ${unbundled.join("\n  ")}`);
    process.exit(1);
  }
}
