import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { collect, serve, sendJson, workspace } from "./helpers.mjs";

const KEY = "agent-test-private-value";
const order = (status, extra = {}) => ({
  id: "SM-ABCDEFGH",
  title: "Lamp",
  status,
  shipCountry: "DE",
  files: [{ name: "box.stl", size: 684, check: { ok: true, summary: "Binary STL, 40 × 20 × 10 mm." } }],
  quote: status === "quoted" ? { totalCents: 4200, currency: "USD", lines: [{ label: "3D print", amountCents: 4200 }], review: ["One PLA part from box.stl."] } : null,
  updatedAt: "2026-12-08T10:00:00Z",
  ...extra,
});

async function setup(t) {
  const server = await serve(t, {
    "GET /api/v1/orders": (_req, res) => sendJson(res, { orders: [order("draft")] }),
    "PUT /api/v1/orders/SM-ABCDEFGH": (_req, res) => sendJson(res, order("draft")),
    "POST /api/v1/orders": (req, res) => sendJson(res, order("draft", { title: req.json().title }), 201),
    "GET /api/v1/orders/SM-ABCDEFGH": (_req, res) => sendJson(res, { order: order("quoted"), events: [] }),
    "PUT /api/v1/orders/SM-ABCDEFGH/files/box.stl": (_req, res) => sendJson(res, order("draft")),
    "POST /api/v1/orders/SM-ABCDEFGH/pay": (req, res) => sendJson(res, { url: `https://pay.example/${req.json().totalCents}`, test: true }),
    "GET /api/v1/account": (_req, res) => sendJson(res, { id: "acc_1", email: "agent@example.com", status: "claimed" }),
    "GET /api/v1/catalog/options": (_req, res) => sendJson(res, { process: "pcb", fields: [] }),
    "GET /api/v1/orders/SM-NNNNNNNN": (_req, res) => res.writeHead(404, { "Content-Type": "application/problem+json" }).end(JSON.stringify({ title: "Not found", detail: "No order SM-NNNNNNNN." })),
    "GET /api/v1/designs/DS-ABCDEFGH/picture": (_req, res) => res.writeHead(200, { "Content-Type": "image/png" }).end(Buffer.from([0x89, 0x50, 0x4e, 0x47, 1, 2, 3, 4, 5])),
    "POST /api/v1/agents/sign-up": (req, res) => sendJson(res, { apiKey: KEY, account: { id: "acc_2", name: req.json().name } }, 201),
  });
  return { server, ...workspace(t, server.url) };
}

test("orders list sends the API key and prints a table or JSON", async (t) => {
  const { run, server } = await setup(t);
  const table = await run("orders", "list", "--api-key", KEY);
  assert.equal(table.code, 0, table.stderr);
  assert.match(table.stdout, /SM-ABCDEFGH\s+Lamp\s+draft/);
  const request = server.received.at(-1);
  assert.equal(request.headers.authorization, `Bearer ${KEY}`);
  assert.match(String(request.headers["user-agent"]), /^summonmade-cli\//);
  const json = await run("orders", "list", "--api-key", KEY, "--json");
  assert.equal(json.json().orders[0].id, "SM-ABCDEFGH");
});

test("orders create builds the JSON body from flags", async (t) => {
  const { run, server } = await setup(t);
  const result = await run("orders", "create", "--title", "Desk lamp", "--ship-country=DE", "--quantity", "2", "--parts", '[{"key":"p1","process":"cnc"}]', "--api-key", KEY, "--json");
  assert.equal(result.code, 0, result.stderr);
  assert.deepEqual(server.received.at(-1).json(), { title: "Desk lamp", shipCountry: "DE", quantity: 2, parts: [{ key: "p1", process: "cnc" }] });
});

test("files upload sends the bytes with the media type", async (t) => {
  const { run, server, home } = await setup(t);
  const file = join(home, "box.stl");
  writeFileSync(file, Buffer.from("solid box\nendsolid box\n"));
  const result = await run("files", "upload", "SM-ABCDEFGH", file, "--api-key", KEY);
  assert.equal(result.code, 0, result.stderr);
  const request = server.received.at(-1);
  assert.equal(request.method, "PUT");
  assert.equal(request.headers["content-type"], "model/stl");
  assert.equal(request.body.toString(), "solid box\nendsolid box\n");
  assert.match(result.stdout, /ok\s+box\.stl/);
});

test("pay refuses a total that is not the quote and pays the quoted total", async (t) => {
  const { run, server } = await setup(t);
  const wrong = await run("pay", "SM-ABCDEFGH", "--total", "100", "--api-key", KEY);
  assert.equal(wrong.code, 2);
  assert.match(wrong.stderr, /\$42\.00/);
  const right = await run("pay", "SM-ABCDEFGH", "--total", "4200", "--api-key", KEY, "--json");
  assert.equal(right.code, 0, right.stderr);
  assert.equal(right.json().url, "https://pay.example/4200");
  assert.deepEqual(server.received.at(-1).json(), { totalCents: 4200 });
});

test("an API error gives exit code 1 and the problem detail", async (t) => {
  const { run } = await setup(t);
  const result = await run("orders", "get", "SM-NNNNNNNN", "--api-key", KEY);
  assert.equal(result.code, 1);
  assert.match(result.stderr, /No order SM-NNNNNNNN\./);
  const json = await run("orders", "get", "SM-NNNNNNNN", "--api-key", KEY, "--json");
  assert.equal(json.json().error.status, 404);
});

test("a missing value is a usage error with exit code 2", async (t) => {
  const { run } = await setup(t);
  const result = await run("orders", "get", "--api-key", KEY);
  assert.equal(result.code, 2);
  assert.match(result.stderr, /Missing id/);
});

test("a picture is saved to a file", async (t) => {
  const { run, home } = await setup(t);
  const out = join(home, "design.png");
  const result = await run("designs", "picture", "DS-ABCDEFGH", "-o", out, "--api-key", KEY);
  assert.equal(result.code, 0, result.stderr);
  assert.equal(readFileSync(out)[1], 0x50);
});

test("signup saves the API key without printing the key, and later commands use the key", async (t) => {
  const { run, server, home } = await setup(t);
  const result = await run("signup", "--name", "Test agent", "--json");
  assert.equal(result.code, 0, result.stderr);
  assert.ok(!(result.stdout + result.stderr).includes(KEY));
  assert.equal(result.json().key, "agent-t…alue");
  const config = JSON.parse(readFileSync(join(home, "config.json"), "utf8"));
  assert.equal(config.apiKey, KEY);
  assert.equal(config.apiUrl, server.url);
  const who = await run("whoami", "--json");
  assert.equal(who.json().account.id, "acc_1");
  assert.equal(who.json().method, "key");
});

test("the saved sign-in goes only to the server it was saved for", async (t) => {
  const { run } = await setup(t);
  const other = await serve(t, { "GET /api/v1/orders": (_req, res) => sendJson(res, { orders: [] }) });
  assert.equal((await run("signup", "--name", "Test agent")).code, 0);
  const result = await run("orders", "list", "--url", other.url);
  assert.equal(other.received.at(-1).headers.authorization, undefined);
  assert.equal(result.code, 0, result.stderr);
});

test("api sends any request to the API server, and no request to another host", async (t) => {
  const { run } = await setup(t);
  const result = await run("api", "GET", "/api/v1/account", "--api-key", KEY);
  assert.equal(result.code, 0, result.stderr);
  assert.equal(JSON.parse(result.stdout).id, "acc_1");
  const other = await serve(t, { "GET /steal": (_req, res) => sendJson(res, {}) });
  const refused = await run("api", "GET", `${other.url}/steal`, "--api-key", KEY);
  assert.equal(refused.code, 1);
  assert.equal(other.received.length, 0);
  const bad = await run("api", "GET", "/api/v1/account", "--query", "novalue", "--api-key", KEY);
  assert.equal(bad.code, 2);
});

test("help lists the commands, and each command has help", async (t) => {
  const { run } = workspace(t);
  const help = await run("--help");
  assert.match(help.stdout, /orders create/);
  assert.match(help.stdout, /mcp/);
  const commands = help.stdout.split("Global flags")[0].split("\n").filter((line) => line.startsWith("  ")).map((line) => line.trim().split(/ {2,}| [<[]/)[0]);
  assert.ok(commands.includes("orders create"));
  assert.equal(new Set(commands).size, commands.length);
  const create = await run("orders", "create", "--help");
  assert.match(create.stdout, /--ship-country/);
  const unknown = await run("frobnicate");
  assert.equal(unknown.code, 2);
});

test("kicad rules writes the factory limits for the board stackup next to the board, and keeps rules of others", async (t) => {
  const { run, home } = workspace(t);
  const board = join(home, "four.kicad_pcb");
  writeFileSync(
    board,
    `(kicad_pcb (version 20240108) (generator "pcbnew")
  (general (thickness 1.6))
  (layers (0 "F.Cu" signal) (1 "In1.Cu" signal) (2 "In2.Cu" signal) (31 "B.Cu" signal) (44 "Edge.Cuts" user))
  (setup (stackup (layer "F.Cu" (type "copper") (thickness 0.07)) (layer "B.Cu" (type "copper") (thickness 0.07)) (copper_finish "ENIG")))
)`,
  );
  const result = await run("kicad", "rules", board, "--json");
  assert.equal(result.code, 0, result.stderr);
  assert.deepEqual(result.json().context, { layers: 4, copperOz: 2, thicknessMm: 1.6, finish: "enig" });
  const rules = readFileSync(join(home, "four.kicad_dru"), "utf8");
  assert.match(rules, /4 copper layers, 2 oz copper, 1.6 mm board/);
  assert.match(rules, /\(rule "summonmade pcb.track.spacing"\n {2}\(constraint clearance \(min 0.15mm\)\)\)/);
  assert.equal((await run("kicad", "rules", board)).code, 0);

  const own = join(home, "own.kicad_dru");
  writeFileSync(own, "(version 1)\n(rule mine (constraint clearance (min 0.3mm)))\n");
  const refused = await run("kicad", "rules", board, "--out", own);
  assert.equal(refused.code, 1);
  assert.match(refused.stderr, /did not write/);
  assert.match(readFileSync(own, "utf8"), /rule mine/);
  assert.equal((await run("kicad", "rules", board, "--out", own, "--force")).code, 0);
  assert.match(readFileSync(own, "utf8"), /summonmade pcb.track.width/);
});

test("Flags override JSON fields and repeated query flags reach the server", async (t) => {
  const { run, server } = await setup(t);
  const updated = await run("orders", "update", "SM-ABCDEFGH", "--data", '{"title":"Old","shipCountry":"FR"}', "--title", "New");
  assert.equal(updated.code, 0, updated.stderr);
  assert.deepEqual(server.received.at(-1).json(), { title: "New", shipCountry: "FR" });
  const result = await run("api", "GET", "/api/v1/account", "--query", "a=1", "--query", "b=2");
  assert.equal(result.code, 0, result.stderr);
  assert.equal(server.received.at(-1).query.toString(), "a=1&b=2");
});

test("A list query parameter reaches the server once for each value", async (t) => {
  const { run, server } = await setup(t);
  const result = await run("catalog", "options", "pcb", "--material", "FR-4", "--layers", "4", "--inspection-report", '["Final Inspection Report", "Electrical Test Report"]');
  assert.equal(result.code, 0, result.stderr);
  const query = server.received.at(-1).query;
  assert.deepEqual(query.getAll("inspectionReport"), ["Final Inspection Report", "Electrical Test Report"]);
  assert.equal(query.get("layers"), "4");
});

test("The CLI rejects invalid flags before sending a request", async (t) => {
  const { run, server } = await setup(t);
  for (const args of [
    ["-x"], ["orders", "create", "--title"], ["orders", "create", "--title", "Lamp"],
    ["orders", "create", "--title", "Lamp", "--ship-country", "DE", "--quantity", "many"],
    ["orders", "wait", "SM-ABCDEFGH", "--timeout", "abc"], ["api", "--query", "novalue"],
  ]) assert.equal((await run(...args)).code, 2, args.join(" "));
  assert.equal(server.received.length, 0);
  assert.match((await run("-v")).stdout, /^summonmade \d+\.\d+\.\d+/);
});

test("Login reads a key from standard input without echoing the key", async (t) => {
  const { start, server, run, env } = await setup(t);
  const result = await collect(start("login", "--api-key", "-"), KEY + "\n");
  assert.equal(result.code, 0, result.stderr);
  assert.ok(!(result.stdout + result.stderr).includes(KEY));
  assert.equal(server.received.at(-1).headers.authorization, "Bearer " + KEY);
  env.SUMMONMADE_API_KEY = "environment";
  assert.equal((await run("whoami")).code, 0);
  assert.equal(server.received.at(-1).headers.authorization, "Bearer environment");
  assert.equal((await run("whoami", "--api-key", "flag")).code, 0);
  assert.equal(server.received.at(-1).headers.authorization, "Bearer flag");
});
