/**
 * Runs the built command (dist/summonmade.mjs) as a user does: the version, a file check, the
 * profile, a board check, and the MCP server over standard input and output. Nothing here needs an
 * account or the network.
 *
 *   node scripts/smoke.mjs
 */
import { spawn, spawnSync } from "node:child_process";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const bin = resolve(here, "..", "dist", "summonmade.mjs");
const fixtures = resolve(here, "..", "..", "core", "test", "fixtures");
const board = resolve(here, "..", "..", "pcb", "examples", "led-board.board.json");
const env = { ...process.env, SUMMONMADE_HOME: mkdtempSync(join(tmpdir(), "summonmade-smoke-")), NO_COLOR: "1" };
let failures = 0;

function expect(name, ok, detail = "") {
  if (!ok) failures++;
  console.log(`${ok ? "pass" : "FAIL"}  ${name}${!ok && detail ? `: ${detail}` : ""}`);
}

const cli = (...args) => spawnSync(process.execPath, [bin, ...args], { encoding: "utf8", env });

const version = cli("--version");
expect("--version prints the version", version.status === 0 && /^summonmade \d+\.\d+\.\d+/.test(version.stdout), version.stdout + version.stderr);

const check = cli("check", join(fixtures, "box.stl"), join(fixtures, "clock-board.zip"), "--json");
const checked = JSON.parse(check.stdout || "[]");
expect("check passes a closed STL and a Gerber zip", check.status === 0 && checked.length === 2 && checked.every((f) => f.check.ok), check.stdout + check.stderr);

const open = cli("check", join(fixtures, "open-box.stl"));
expect("check fails an open STL with exit code 1", open.status === 1 && /not closed/.test(open.stdout), open.stdout + open.stderr);

const profile = cli("profile", "track", "width", "--json");
expect("profile lists the track width rules", profile.status === 0 && JSON.parse(profile.stdout).rules.length > 0, profile.stderr);

const boardCheck = cli("board", "check", board, "--json");
expect("board check runs the rule checks of a board", boardCheck.status === 1 && JSON.parse(boardCheck.stdout).counts.error > 0, boardCheck.stdout.slice(0, 300) + boardCheck.stderr);

const mcp = spawn(process.execPath, [bin, "mcp"], { env, stdio: ["pipe", "pipe", "inherit"] });
const answers = new Map();
let buffer = "";
mcp.stdout.on("data", (chunk) => {
  buffer += chunk;
  for (let end = buffer.indexOf("\n"); end >= 0; end = buffer.indexOf("\n")) {
    const line = buffer.slice(0, end).trim();
    buffer = buffer.slice(end + 1);
    if (line) {
      const message = JSON.parse(line);
      if (message.id !== undefined) answers.set(message.id, message);
    }
  }
});
const ask = async (id, method, params) => {
  mcp.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", id, method, params })}\n`);
  for (let i = 0; i < 200 && !answers.has(id); i++) await new Promise((r) => setTimeout(r, 50));
  return answers.get(id);
};
const init = await ask(1, "initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "smoke", version: "1.0.0" } });
expect("the MCP server answers initialize", init?.result?.serverInfo?.name === "summonmade", JSON.stringify(init));
mcp.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized" })}\n`);
const tools = await ask(2, "tools/list", {});
const names = tools?.result?.tools?.map((t) => t.name) ?? [];
expect("the MCP server lists local and platform tools", names.includes("check_files") && names.includes("create_order"), names.join(", "));
const call = await ask(3, "tools/call", { name: "check_files", arguments: { paths: [join(fixtures, "part.3mf")] } });
expect("check_files checks a 3MF", call?.result?.structuredContent?.passed === true, JSON.stringify(call).slice(0, 300));
const signedOut = await ask(4, "tools/call", { name: "list_orders", arguments: {} });
expect("a platform tool without a sign-in says how to sign in", signedOut?.result?.isError === true && /summonmade login/.test(JSON.stringify(signedOut.result.content)), JSON.stringify(signedOut).slice(0, 300));
mcp.stdin.end();

console.log(failures ? `\n${failures} failed` : "\nAll passed");
process.exit(failures ? 1 : 0);
