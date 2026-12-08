import { commands } from "../packages/cli/src/commands";
import { GLOBAL_FLAGS, GROUPS } from "../packages/cli/src/main";
import { localTools, toolName } from "../packages/cli/src/mcp";
import { operations } from "../packages/cli/src/spec";

/**
 * The reference pages of the CLI and the MCP server, made from the command table and the tool list,
 * so the docs and the code cannot drift apart. scripts/docs.mjs writes them to docs/.
 */

const cell = (text: string) => text.replace(/\|/g, "\\|").replace(/\n/g, " ");

function flagTable(rows: [string, string][]) {
  return ["| Flag | What it does |", "| --- | --- |", ...rows.map(([flag, text]) => `| \`${cell(flag)}\` | ${cell(text)} |`)].join("\n");
}

export function cliReference(): string {
  const out: string[] = [];
  out.push("## Global flags", "", "Every command takes these flags.", "", flagTable(GLOBAL_FLAGS), "");
  out.push(
    "## Exit codes",
    "",
    "| Code | Meaning |",
    "| --- | --- |",
    "| `0` | The command is done, and every check passes. |",
    "| `1` | A check fails, or the API refuses the request. |",
    "| `2` | The command line is wrong: an unknown command, a missing value or a bad flag. |",
    "| `3` | `orders wait` stopped at the timeout, and the factory has not priced the order yet. |",
    "",
    "With `--json`, an error prints as `{\"error\": {\"message\", \"status\", \"problem\"}}` on standard output.",
    "",
  );
  for (const group of GROUPS) {
    const rows = commands.filter((c) => c.group === group);
    if (!rows.length) continue;
    out.push(`## ${group}`, "");
    for (const c of rows) {
      out.push(`### summonmade ${c.words.join(" ")}`, "", c.summary, "", "```sh", `summonmade ${c.words.join(" ")}${c.usage ? ` ${c.usage}` : ""}`, "```", "");
      if (c.flags?.length) out.push(flagTable(c.flags), "");
      if (c.operations?.length) out.push(`API: ${c.operations.map((id) => `\`${id}\``).join(", ")}.`, "");
    }
  }
  return out.join("\n").trimEnd();
}

export function mcpReference(): string {
  const out: string[] = [];
  out.push(
    "## Local tools",
    "",
    "These tools work on files on your computer and need no account.",
    "",
    "| Tool | What it does |",
    "| --- | --- |",
    ...localTools.map((t) => `| \`${t.name}\` | ${cell(t.description)} |`),
    "",
    "## Platform tools",
    "",
    "One tool for each operation of the summonmade.com API. They use the sign-in of the CLI (`summonmade login`) or the `SUMMONMADE_API_KEY` environment variable. `upload_file` reads the file from a path on your computer; tools that answer with a file save the file to `saveTo` or return a picture.",
    "",
    "| Tool | What it does |",
    "| --- | --- |",
    ...operations.map((op) => `| \`${toolName(op.id)}\` | ${cell(op.summary)} |`),
  );
  return out.join("\n");
}
