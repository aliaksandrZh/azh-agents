import { build } from "esbuild";

const entries = [
  ["src/index.ts", "dist/index.js"],
  ["src/bridge/index.ts", "dist/bridge/index.js"],
  ["src/bridge/cli.ts", "dist/bridge/cli.js"],
  ["src/mcp/index.ts", "dist/mcp/index.js"],
  ["src/mcp/cli.ts", "dist/mcp/cli.js"],
  ["src/stub/index.ts", "dist/stub/index.js"],
  ["src/stub/cli.ts", "dist/stub/cli.js"],
  ["src/entry/index.ts", "dist/entry/index.js"],
  ["src/entry/cli.ts", "dist/entry/cli.js"],
  ["src/provision/index.ts", "dist/provision/index.js"],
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
