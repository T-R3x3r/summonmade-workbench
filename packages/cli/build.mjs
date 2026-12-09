/**
 * Builds the `summonmade` command into dist/: one ES module for Node.js 20 or newer with every
 * dependency inside, so installing the package installs no other package. The board tools load
 * on first use from chunks next to the entry file. Some board libraries name the factories and part
 * suppliers that they work with; the neutral-names plugin removes these names, and the build fails
 * when a built file still holds one.
 *
 *   node build.mjs           build dist/
 *   node build.mjs --watch   build again after each change
 */
import { checkFolder, neutralNamesEsbuild } from "../../scripts/neutral-names.mjs";
import { optionalStub } from "../../scripts/optional-stub.mjs";
import { build, context } from "esbuild";
import { readFileSync, rmSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const { version } = JSON.parse(readFileSync(join(here, "package.json"), "utf8"));
const require = createRequire(import.meta.url);
/** The board compiler is written for zod 3; the zod3 package is zod 3 under another name. */
const zod3 = dirname(require.resolve("zod3/package.json"));

const options = {
  entryPoints: { summonmade: join(here, "src/bin.ts") },
  outdir: join(here, "dist"),
  bundle: true,
  splitting: true,
  platform: "node",
  format: "esm",
  target: "node20",
  outExtension: { ".js": ".mjs" },
  chunkNames: "chunks/[name]-[hash]",
  minify: true,
  legalComments: "linked",
  logLevel: "warning",
  plugins: [optionalStub(), neutralNamesEsbuild()],
  alias: { zod: zod3 },
  loader: { ".txt": "text" },
  define: { __SUMMONMADE_VERSION__: JSON.stringify(version) },
  banner: {
    js: "#!/usr/bin/env node\nimport { createRequire as __createRequire } from 'node:module'; const require = __createRequire(import.meta.url);",
  },
};

rmSync(join(here, "dist"), { recursive: true, force: true });
if (process.argv.includes("--watch")) {
  const ctx = await context(options);
  await ctx.watch();
  console.log("Watching src/ for changes.");
} else {
  await build(options);
  const found = checkFolder(options.outdir);
  if (found.length) {
    console.error(`A supplier name is in ${found.length} places of dist/:\n  ${found.join("\n  ")}`);
    process.exit(1);
  }
}
