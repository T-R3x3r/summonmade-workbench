// Prints the section of CHANGELOG.md for one version, as the notes of a GitHub release.
// Usage: node scripts/release-notes.mjs v0.1.0
import { readFileSync } from "node:fs";

const version = (process.argv[2] ?? "").replace(/^v/, "");
if (!version) {
  console.error("Usage: node scripts/release-notes.mjs <version>");
  process.exit(2);
}
const lines = readFileSync(new URL("../CHANGELOG.md", import.meta.url), "utf8").split(/\r?\n/);
const start = lines.findIndex((line) => line.startsWith(`## ${version}`) || line.startsWith(`## [${version}]`));
if (start < 0) {
  console.error(`CHANGELOG.md has no section for ${version}.`);
  process.exit(1);
}
const end = lines.findIndex((line, i) => i > start && line.startsWith("## "));
const body = lines
  .slice(start + 1, end < 0 ? undefined : end)
  .filter((line) => !/^\[[^\]]+\]: /.test(line))
  .join("\n")
  .trim();
console.log(`${body}

## Install

- CLI and MCP server: \`npm install -g https://github.com/T-R3x3r/summonmade-workbench/releases/download/v${version}/summonmade.tgz\`
- Desktop app: download the installer for your system below. The installers are not signed yet; see the README for the first start.
`);
