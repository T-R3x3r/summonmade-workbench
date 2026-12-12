import { createRequire } from "node:module";
import { dirname } from "node:path";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";
import { neutralNamesVite } from "../../scripts/neutral-names.mjs";

/** The board compiler packages are written for zod 3; the zod3 package is zod 3 under another name. */
const zod3 = dirname(createRequire(import.meta.url).resolve("zod3/package.json"));

// Some board libraries hold the names of factories and part suppliers: the neutral-names plugin removes
// them, also in the workers, and stops the build when an output file still holds one.
export default defineConfig({
  plugins: [react(), neutralNamesVite()],
  clearScreen: false,
  resolve: { alias: { zod: zod3 } },
  server: { port: 1420, strictPort: true, watch: { ignored: ["**/src-tauri/**"] } },
  envPrefix: ["VITE_", "TAURI_ENV_"],
  worker: { format: "es", plugins: () => [neutralNamesVite()] },
  build: { target: "es2022", chunkSizeWarningLimit: 6000 },
});
