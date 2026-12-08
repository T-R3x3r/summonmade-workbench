import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { Client as McpClient } from "@modelcontextprotocol/client";
import { InMemoryTransport } from "@modelcontextprotocol/server";
import { createServer } from "../src/mcp";
import { freshHome, mockServer, sendJson } from "./helpers";

declare const __TEST_ROOT__: string;
const KEY = "sm_test0000000000000000000000000000";
let api: Awaited<ReturnType<typeof mockServer>>;
let home: string;

before(async () => {
  home = freshHome();
  api = await mockServer({
    "PUT /api/v1/orders/SM-ABCDEFGH/files/case.stl": (_req, res) => sendJson(res, { id: "SM-ABCDEFGH", files: [{ name: "case.stl", check: { ok: true } }] }),
    "GET /api/v1/designs/DS-ABCDEFGH/picture": (_req, res) => res.writeHead(200, { "Content-Type": "image/png" }).end(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0])),
  });
});
after(() => api.close());

async function connect() {
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  const server = createServer({ url: api.url, apiKey: KEY });
  await server.connect(serverSide);
  const client = new McpClient({ name: "test agent", version: "1.0.0" });
  await client.connect(clientSide);
  return client;
}

test("the server lists the local tools and one tool per API operation", async () => {
  const client = await connect();
  const { tools } = await client.listTools();
  const names = tools.map((t) => t.name);
  for (const name of ["check_files", "profile_rules", "check_board_file", "export_board_file", "check_board", "kicad_erc", "kicad_drc", "list_design_files", "create_order", "upload_file", "pay_order", "get_order"]) assert.ok(names.includes(name), name);
  await client.close();
});

test("check_files checks a local file", async () => {
  const client = await connect();
  const result = await client.callTool({ name: "check_files", arguments: { paths: [join(__TEST_ROOT__, "packages/core/test/fixtures/box.stl")] } });
  assert.ok(!result.isError, JSON.stringify(result.content));
  const data = result.structuredContent as { passed: boolean; files: { check: { format: string } }[] };
  assert.equal(data.passed, true);
  assert.equal(data.files[0].check.format, "Binary STL");
  await client.close();
});

test("upload_file reads the file from a local path and names the agent", async () => {
  const file = join(home, "case.stl");
  writeFileSync(file, "solid case\nendsolid case\n");
  const client = await connect();
  const result = await client.callTool({ name: "upload_file", arguments: { orderId: "SM-ABCDEFGH", file } });
  assert.ok(!result.isError, JSON.stringify(result.content));
  const request = api.received.at(-1)!;
  assert.equal(request.path, "/api/v1/orders/SM-ABCDEFGH/files/case.stl");
  assert.equal(request.headers["content-type"], "model/stl");
  assert.equal(request.headers["summonmade-agent"], "test agent");
  assert.equal(request.headers.authorization, `Bearer ${KEY}`);
  await client.close();
});

test("a picture comes back as an image", async () => {
  const client = await connect();
  const result = await client.callTool({ name: "get_design_picture", arguments: { designId: "DS-ABCDEFGH" } });
  const content = result.content as { type: string; mimeType?: string }[];
  assert.equal(content[0].type, "image");
  assert.equal(content[0].mimeType, "image/png");
  await client.close();
});

test("profile_rules filters the rules", async () => {
  const client = await connect();
  const result = await client.callTool({ name: "profile_rules", arguments: { words: "track width" } });
  const data = result.structuredContent as { rules: { id: string; when?: string }[] };
  assert.ok(data.rules.length > 0 && data.rules.every((r) => r.id.startsWith("pcb.track")));
  await client.close();
});
