import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { build } from "esbuild";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const zod3 = dirname(createRequire(import.meta.url).resolve("zod3/package.json"));
const bundle = join(root, "node_modules", ".cache", "summonmade-docs", "docs.mjs");
await build({
  entryPoints: [join(root, "scripts", "docs.ts")],
  outfile: bundle,
  bundle: true,
  platform: "node",
  format: "esm",
  target: "node22",
  logLevel: "error",
  alias: { zod: zod3 },
  banner: { js: "import { createRequire as __createRequire } from 'node:module'; const require = __createRequire(import.meta.url);" },
});
const { cliReference, mcpReference } = await import(pathToFileURL(bundle).href);

const pages = {
  "docs/cli.md": `# CLI reference

The \`summonmade\` command orders custom hardware from the terminal and checks design files on your computer. This page lists every command; \`summonmade <command> --help\` shows the same text. Commands that call the API work with the browser sign-in (\`summonmade login\`) or an API key.

${cliReference()}
`,
  "docs/mcp.md": `# MCP server

\`summonmade mcp\` starts a Model Context Protocol server on standard input and output. Agents such as Claude Code, Codex and Cursor start the server and call the tools below. The setup for each agent is in the [README](../README.md#use-with-ai-agents).

${mcpReference()}
`,
};

const siteIndex = process.argv.indexOf("--site");
const site = siteIndex > 0 ? process.argv[siteIndex + 1] : undefined;
if (siteIndex > 0 && !site) {
  console.error("--site needs a folder.");
  process.exit(2);
}
if (site) {
  const folder = resolve(site);
  pages[join(folder, "commands.md")] = `---
title: Command reference
description: Every command of the summonmade CLI, with the flags and the API operations behind each command.
---

This page comes from the code of the CLI; \`summonmade <command> --help\` shows the same text.

${cliReference()}
`;
  pages[join(folder, "mcp-tools.md")] = `---
title: Local MCP tools
description: The tools of the local MCP server that summonmade mcp starts, for files on your computer and for the API.
---

\`summonmade mcp\` starts the server on standard input and output. [Local MCP server](/docs/cli/mcp/) shows the setup for each agent.

${mcpReference()}
`;
}

const check = process.argv.includes("--check");
let stale = 0;
for (const [path, text] of Object.entries(pages)) {
  const file = resolve(root, path);
  const current = existsSync(file) ? readFileSync(file, "utf8").replace(/\r\n/g, "\n") : "";
  if (current === text) continue;
  if (check) {
    stale++;
    console.error(`${path} is out of date. Run the same command without --check.`);
  } else {
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, text);
    console.log(`Wrote ${path}.`);
  }
}
process.exit(stale ? 1 : 0);
