/**
 * Refreshes openapi.json, the copy of the API description that the commands and the MCP tools are
 * built from. The copy leaves out the operations and schemas for administrators.
 *
 *   node scripts/update-openapi.mjs [address]       write openapi.json
 *   node scripts/update-openapi.mjs --check         exit 1 when the copy differs from the live API
 */
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const target = join(here, "..", "openapi.json");
const check = process.argv.includes("--check");
const base = process.argv.slice(2).find((a) => !a.startsWith("--")) ?? "https://summonmade.com";

const response = await fetch(`${base}/openapi.json`, { headers: { Accept: "application/json" } });
if (!response.ok) {
  console.error(`${base}/openapi.json: HTTP ${response.status}`);
  process.exit(1);
}
const document = await response.json();
for (const [path, methods] of Object.entries(document.paths)) {
  if (path.startsWith("/api/v1/admin")) delete document.paths[path];
  else for (const [method, op] of Object.entries(methods)) if (op.tags?.includes("admin")) delete methods[method];
}
/** Schemas that no operation outside the admin operations names. */
const used = new Set();
const walk = (value) => {
  if (Array.isArray(value)) return value.forEach(walk);
  if (!value || typeof value !== "object") return;
  if (typeof value.$ref === "string") {
    const name = value.$ref.split("/").pop();
    if (!used.has(name)) {
      used.add(name);
      walk(document.components.schemas[name]);
    }
  }
  for (const item of Object.values(value)) walk(item);
};
walk(document.paths);
walk(document.webhooks);
for (const name of Object.keys(document.components.schemas)) if (!used.has(name)) delete document.components.schemas[name];
document.servers = [{ url: "https://summonmade.com" }];
const text = `${JSON.stringify(document, null, 2)}\n`;
if (check) {
  const same = readFileSync(target, "utf8").replace(/\r\n/g, "\n") === text;
  console.log(same ? "openapi.json matches the live API." : "openapi.json differs from the live API. Run npm run update-openapi.");
  process.exit(same ? 0 : 1);
}
writeFileSync(target, text);
console.log(`Wrote openapi.json: ${Object.keys(document.paths).length} paths, version ${document.info.version}.`);
