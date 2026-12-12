import { checkFolder, neutralNamesEsbuild } from "../../scripts/neutral-names.mjs";
import { build } from "esbuild";
import { rmSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const require = createRequire(import.meta.url);
const zod3 = dirname(require.resolve("zod3/package.json"));

const outdir = join(here, "dist");
rmSync(outdir, { recursive: true, force: true });
await build({
  entryPoints: { summonmade: join(here, "src/bin.ts") },
  outdir,
  bundle: true,
  splitting: true,
  platform: "node",
  format: "esm",
  target: "node22",
  outExtension: { ".js": ".mjs" },
  chunkNames: "chunks/[name]-[hash]",
  minify: true,
  legalComments: "linked",
  logLevel: "warning",
  plugins: [neutralNamesEsbuild()],
  alias: { zod: zod3 },
  loader: { ".txt": "text" },
  banner: {
    js: "#!/usr/bin/env node\nimport { createRequire as __createRequire } from 'node:module'; const require = __createRequire(import.meta.url);",
  },
});
const found = checkFolder(outdir);
if (found.length) {
  console.error(`A supplier name is in ${found.length} places of dist/:\n  ${found.join("\n  ")}`);
  process.exit(1);
}
