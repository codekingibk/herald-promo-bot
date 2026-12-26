// Bundles src/server.ts into dist/server.cjs for the Render backend.
// pg stays external so it is loaded from node_modules at runtime.
import { build } from "esbuild";

await build({
  entryPoints: ["src/server.ts"],
  bundle: true,
  platform: "node",
  target: "node20",
  format: "cjs",
  outfile: "dist/server.cjs",
  external: ["pg"],
  logLevel: "info",
});
