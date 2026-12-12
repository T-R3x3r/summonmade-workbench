import assert from "node:assert/strict";
import { readFileSync, statSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { test } from "node:test";
import { Client } from "@modelcontextprotocol/client";
import { StdioClientTransport } from "@modelcontextprotocol/client/stdio";
import { bin, fixtures, sendJson, serve, workspace } from "./helpers.mjs";

const key = "test-agent-private-credential";
const secret = "private-response-value";

async function connect(t) {
  const api = await serve(t, {
    "POST /api/v1/agents/sign-up": (_, res) => sendJson(res, { apiKey: key, account: { id: "agent" } }, 201),
    "POST /api/v1/keys": (_, res) => sendJson(res, { apiKey: secret, key: { id: "key" } }),
    "POST /api/v1/webhooks": (_, res) => sendJson(res, { secret, webhook: { id: "hook" } }),
    "PUT /api/v1/orders/SM-ABCDEFGH/files/box.stl": (_, res) => sendJson(res, { id: "SM-ABCDEFGH", files: [] }),
    "GET /api/v1/designs/DS-ABCDEFGH/picture": (_, res) => res.writeHead(200, { "Content-Type": "image/png" }).end(Buffer.from("89504e470d0a1a0a00", "hex")),
    "GET /api/v1/catalog/components": (req, res) => sendJson(res, { cached: false, ageSeconds: 0, parts: [{ manufacturer: "Espressif Systems", mpn: req.query.get("q"), package: "QFN-32-EP(5x5)", description: "", stock: 4987, assemblyClass: "special", setupUsd: 3, prices: [{ from: 1, through: null, unitUsd: 1.78 }] }] }),
  });
  const client = new Client({ name: "test agent", version: "1.0.0" });
  t.after(() => client.close());
  const dir = workspace(t, api.url);
  await client.connect(new StdioClientTransport({ command: process.execPath, args: [bin, "mcp"], env: dir.env, cwd: dir.home }));
  assert.equal(client.getServerVersion().name, "summonmade");
  async function call(name, args, error = false) {
    const reply = await client.callTool({ name, arguments: args });
    for (const value of [key, secret]) assert.ok(!JSON.stringify(reply).includes(value), name);
    assert.equal(Boolean(reply.isError), error, JSON.stringify(reply.content));
    return reply;
  }
  return { ...dir, api, client, call };
}

test("Every API operation has a CLI command and an MCP tool with an object schema", async (t) => {
  const { client, run } = await connect(t);
  const { tools } = await client.listTools();
  const byName = new Map(tools.map((tool) => [tool.name, tool]));
  assert.equal(byName.size, tools.length);
  const operations = (await run("operations", "--json")).json();
  assert.ok(operations.length > 0);
  for (const { id, path, command } of operations) {
    assert.doesNotMatch(path, /^\/api\/v1\/admin/);
    assert.notEqual(command, "summonmade api", id);
    assert.ok(byName.has(id.replace(/[A-Z]/g, (c) => "_" + c.toLowerCase())), id);
  }
  for (const { name, inputSchema } of tools) {
    assert.equal(inputSchema.type, "object", name);
    for (const field of inputSchema.required ?? []) assert.ok(inputSchema.properties[field], name);
  }
  assert.deepEqual(byName.get("upload_file").inputSchema.required, ["orderId", "file"]);
  for (const name of ["check_files", "get_order", "check_board_file", "profile_rules", "list_design_files", "kicad_erc", "kicad_drc"])
    assert.equal(byName.get(name).annotations.readOnlyHint, true, name);
  for (const name of ["kicad_rules", "export_board_file", "get_design_picture", "download_file"])
    assert.equal(byName.get(name).annotations.readOnlyHint, false, name);
});

test("MCP calls public tools without sign-in and asks for sign-in before the others", async (t) => {
  const { api, call } = await connect(t);
  const found = await call("search_electronic_parts", { q: "ESP32-C3" });
  assert.match(JSON.stringify(found.content), /ESP32-C3/);
  assert.equal(api.received.at(-1).headers.authorization, undefined);
  const refused = await call("list_orders", {}, true);
  assert.match(JSON.stringify(refused.content), /Not signed in/);
  assert.equal(api.received.length, 1);
});

test("MCP checks files, validates the path list and filters profile rules", async (t) => {
  const { call } = await connect(t);
  const { structuredContent } = await call("check_files", { paths: ["box.stl", "part.3mf"].map((file) => join(fixtures, file)) });
  assert.equal(structuredContent.passed, true);
  assert.deepEqual(structuredContent.files.map((file) => file.check.format), ["Binary STL", "3MF"]);
  const pair = await call("check_files", { paths: ["clock-bom.csv", "clock-cpl.csv"].map(file => join(fixtures, file)) });
  assert.equal(pair.structuredContent.files[1].check.assembly[2].mpn, "STM32G030F6P6");
  assert.equal(pair.structuredContent.files[1].check.assembly[2].rotation, 180);
  const bad = await call("check_files", { paths: "box.stl" }, true);
  assert.doesNotMatch(JSON.stringify(bad.content), /does not exist/);
  const { rules } = (await call("profile_rules", { words: "track width" })).structuredContent;
  assert.ok(rules.length && rules.every((rule) => rule.id.startsWith("pcb.track")));
});

test("MCP saves secrets privately and uses the saved sign-in for uploads and pictures", async (t) => {
  const { call, home, settings, api } = await connect(t);
  assert.match(JSON.stringify((await call("list_orders", {}, true)).content), /summonmade login/);
  const signup = await call("agent_sign_up", { name: "Test agent" });
  assert.equal(signup.structuredContent.key, "test-ag…tial");
  assert.equal(JSON.parse(readFileSync(settings)).apiKey, key);
  for (const [name, args] of [["create_api_key", { name: "test" }], ["create_webhook", { url: "https://example.org/hook" }]]) {
    const { savedIn } = (await call(name, args)).structuredContent;
    assert.equal(dirname(resolve(savedIn)), home);
    assert.equal(readFileSync(savedIn, "utf8").trim(), secret);
    if (process.platform !== "win32") assert.equal(statSync(savedIn).mode & 0o077, 0);
  }
  const file = join(fixtures, "box.stl");
  await call("upload_file", { orderId: "SM-ABCDEFGH", file });
  const request = api.received.at(-1);
  assert.deepEqual(request.body, readFileSync(file));
  assert.equal(request.headers["content-type"], "model/stl");
  assert.equal(request.headers["summonmade-agent"], "test agent");
  assert.equal(request.headers.authorization, "Bearer " + key);
  const { content } = await call("get_design_picture", { designId: "DS-ABCDEFGH" });
  assert.equal(content[0].type, "image");
  assert.equal(content[0].mimeType, "image/png");
});
