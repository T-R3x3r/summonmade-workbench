/**
 * Runs the tests of the Workbench with the test runner of Node.js.
 *
 *   node scripts/test.mjs                    every *.test.ts in packages/<name>/test and apps/<name>/test
 *   node scripts/test.mjs packages/cli/test  the tests in one folder (or single files)
 *
 * esbuild bundles each test file into node_modules/.cache/summonmade-tests/, because the packages
 * export TypeScript source. "zod" resolves to zod 3 for the board compiler, and optional packages of
 * the board compiler that are not installed resolve to an empty module.
 */
import { optionalStub } from "./optional-stub.mjs";
import { spawnSync } from "node:child_process";
import { existsSync, readdirSync, rmSync, statSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const require = createRequire(import.meta.url);
const zod3 = dirname(require.resolve("zod3/package.json"));

const targets = process.argv.slice(2).filter((a) => !a.startsWith("--"));
const files = [];
const collect = (path) => {
  if (statSync(path).isDirectory()) for (const entry of readdirSync(path).sort()) collect(join(path, entry));
  else if (path.endsWith(".test.ts")) files.push(path);
};
if (targets.length) for (const t of targets) collect(resolve(root, t));
else for (const group of ["packages", "apps"]) for (const pkg of readdirSync(join(root, group))) if (existsSync(join(root, group, pkg, "test"))) collect(join(root, group, pkg, "test"));
if (!files.length) {
  console.error("No test files found.");
  process.exit(1);
}

const out = join(root, "node_modules", ".cache", "summonmade-tests");
rmSync(out, { recursive: true, force: true });
const entryPoints = Object.fromEntries(files.map((f) => [relative(root, f).split(String.fromCharCode(92)).join("/").replace(/\.ts$/, ""), f]));
await build({
  entryPoints,
  outdir: out,
  bundle: true,
  splitting: true,
  platform: "node",
  format: "esm",
  target: "node20",
  outExtension: { ".js": ".mjs" },
  logLevel: "warning",
  plugins: [optionalStub()],
  alias: { zod: zod3 },
  loader: { ".txt": "text" },
  define: { __SUMMONMADE_VERSION__: JSON.stringify("0.0.0-test"), __TEST_ROOT__: JSON.stringify(root.split(String.fromCharCode(92)).join("/")) },
  external: ["esbuild", "typescript"],
  banner: { js: "import { createRequire as __createRequire } from 'node:module'; const require = __createRequire(import.meta.url);" },
});
const bundles = Object.keys(entryPoints).map((name) => join(out, `${name}.mjs`));
const run = spawnSync(process.execPath, ["--test", "--test-reporter=spec", ...bundles], { stdio: "inherit", cwd: root, env: { ...process.env, NO_COLOR: "1" } });
process.exit(run.status ?? 1);
