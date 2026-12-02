import { defineConfig } from "tsup";

export default defineConfig({
  entry: ["src/index.ts"],
  format: "esm",
  target: "node22",
  platform: "node",
  outDir: "dist",
  clean: true,
  // Workspace exports point to TypeScript sources; bundle them for plain `node dist/index.js`.
  noExternal: [/^@billiards\//],
  external: ["ws", "zod"]
});
