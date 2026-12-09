import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { kicadArgs } from "../src/local";
import { freshHome, mockServer, run, sendJson } from "./helpers";

const KEY = "sm_test0000000000000000000000000000";
const order = (status: string, extra: Record<string, unknown> = {}) => ({
  id: "SM-ABCDEFGH",
  title: "Lamp",
  status,
  shipCountry: "DE",
  files: [{ name: "box.stl", size: 684, check: { ok: true, summary: "Binary STL, 40 × 20 × 10 mm." } }],
  quote: status === "quoted" ? { totalCents: 4200, currency: "USD", lines: [{ label: "3D print", amountCents: 4200 }], review: ["One PLA part from box.stl."] } : null,
  updatedAt: "2026-12-08T10:00:00Z",
  ...extra,
});

let server: Awaited<ReturnType<typeof mockServer>>;
let home: string;

before(async () => {
  home = freshHome();
  server = await mockServer({
    "GET /api/v1/orders": (_req, res) => sendJson(res, { orders: [order("draft")] }),
    "POST /api/v1/orders": (req, res) => sendJson(res, order("draft", { title: req.json().title }), 201),
    "GET /api/v1/orders/SM-ABCDEFGH": (_req, res) => sendJson(res, { order: order("quoted"), events: [] }),
    "PUT /api/v1/orders/SM-ABCDEFGH/files/box.stl": (_req, res) => sendJson(res, order("draft")),
    "POST /api/v1/orders/SM-ABCDEFGH/pay": (req, res) => sendJson(res, { url: `https://pay.example/${req.json().totalCents}`, test: true }),
    "GET /api/v1/account": (_req, res) => sendJson(res, { id: "acc_1", email: "agent@example.com", status: "claimed" }),
    "GET /api/v1/orders/SM-NNNNNNNN": (_req, res) => res.writeHead(404, { "Content-Type": "application/problem+json" }).end(JSON.stringify({ title: "Not found", detail: "No order SM-NNNNNNNN." })),
    "GET /api/v1/designs/DS-ABCDEFGH/picture": (_req, res) => res.writeHead(200, { "Content-Type": "image/png" }).end(Buffer.from([0x89, 0x50, 0x4e, 0x47, 1, 2, 3, 4, 5])),
    "POST /api/v1/agents/sign-up": (req, res) => sendJson(res, { apiKey: KEY, account: { id: "acc_2", name: req.json().name } }, 201),
  });
});
after(() => server.close());

test("orders list sends the API key and prints a table or JSON", async () => {
  const table = await run("orders", "list", "--url", server.url, "--api-key", KEY);
  assert.equal(table.code, 0, table.stderr);
  assert.match(table.stdout, /SM-ABCDEFGH\s+Lamp\s+draft/);
  const request = server.received.at(-1)!;
  assert.equal(request.headers.authorization, `Bearer ${KEY}`);
  assert.match(String(request.headers["user-agent"]), /^summonmade-cli\//);
  const json = await run("orders", "list", "--url", server.url, "--api-key", KEY, "--json");
  assert.equal(json.json().orders[0].id, "SM-ABCDEFGH");
});

test("orders create builds the JSON body from flags", async () => {
  const result = await run("orders", "create", "--title", "Desk lamp", "--ship-country", "DE", "--quantity", "2", "--url", server.url, "--api-key", KEY, "--json");
  assert.equal(result.code, 0, result.stderr);
  assert.deepEqual(server.received.at(-1)!.json(), { title: "Desk lamp", shipCountry: "DE", quantity: 2 });
});

test("files upload sends the bytes with the media type", async () => {
  const file = join(home, "box.stl");
  writeFileSync(file, Buffer.from("solid box\nendsolid box\n"));
  const result = await run("files", "upload", "SM-ABCDEFGH", file, "--url", server.url, "--api-key", KEY);
  assert.equal(result.code, 0, result.stderr);
  const request = server.received.at(-1)!;
  assert.equal(request.method, "PUT");
  assert.equal(request.headers["content-type"], "model/stl");
  assert.equal(request.body.toString(), "solid box\nendsolid box\n");
  assert.match(result.stdout, /ok\s+box\.stl/);
});

test("pay refuses a total that is not the quote and pays the quoted total", async () => {
  const wrong = await run("pay", "SM-ABCDEFGH", "--total", "100", "--url", server.url, "--api-key", KEY);
  assert.equal(wrong.code, 2);
  assert.match(wrong.stderr, /\$42\.00/);
  const right = await run("pay", "SM-ABCDEFGH", "--total", "4200", "--url", server.url, "--api-key", KEY, "--json");
  assert.equal(right.code, 0, right.stderr);
  assert.equal(right.json().url, "https://pay.example/4200");
  assert.deepEqual(server.received.at(-1)!.json(), { totalCents: 4200 });
});

test("an API error gives exit code 1 and the problem detail", async () => {
  const result = await run("orders", "get", "SM-NNNNNNNN", "--url", server.url, "--api-key", KEY);
  assert.equal(result.code, 1);
  assert.match(result.stderr, /No order SM-NNNNNNNN\./);
  const json = await run("orders", "get", "SM-NNNNNNNN", "--url", server.url, "--api-key", KEY, "--json");
  assert.equal(json.json().error.status, 404);
});

test("a missing value is a usage error with exit code 2", async () => {
  const result = await run("orders", "get", "--url", server.url, "--api-key", KEY);
  assert.equal(result.code, 2);
  assert.match(result.stderr, /Missing id/);
});

test("a picture is saved to a file", async () => {
  const out = join(home, "design.png");
  const result = await run("designs", "picture", "DS-ABCDEFGH", "--out", out, "--url", server.url, "--api-key", KEY);
  assert.equal(result.code, 0, result.stderr);
  assert.equal(readFileSync(out)[1], 0x50);
});

test("signup saves the API key, and later commands use the key", async () => {
  const result = await run("signup", "--name", "Test agent", "--url", server.url, "--json");
  assert.equal(result.code, 0, result.stderr);
  const config = JSON.parse(readFileSync(join(home, "config.json"), "utf8"));
  assert.equal(config.apiKey, KEY);
  const who = await run("whoami", "--url", server.url, "--json");
  assert.equal(who.json().account.id, "acc_1");
  assert.equal(who.json().method, "key");
});

test("api sends any request", async () => {
  const result = await run("api", "GET", "/api/v1/account", "--url", server.url, "--api-key", KEY);
  assert.equal(result.code, 0, result.stderr);
  assert.equal(JSON.parse(result.stdout).id, "acc_1");
});

test("help lists the commands, and each command has help", async () => {
  const help = await run("--help");
  assert.match(help.stdout, /orders create/);
  assert.match(help.stdout, /mcp/);
  const create = await run("orders", "create", "--help");
  assert.match(create.stdout, /--ship-country/);
  const unknown = await run("frobnicate");
  assert.equal(unknown.code, 2);
});

test("kicad rules writes the factory limits for the board stackup next to the board, and keeps rules of others", async () => {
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

test("kicad drc refills the zones only when kicad-cli has the option", () => {
  const older = kicadArgs("drc", "board.kicad_pcb", "report.json", "Usage: drc [--help] [--output OUTPUT_FILE] [--schematic-parity]");
  assert.ok(!older.includes("--refill-zones"), older.join(" "));
  assert.ok(older.includes("--schematic-parity"));
  const newer = kicadArgs("drc", "board.kicad_pcb", "report.json", "  --refill-zones   Refill zones before running DRC");
  assert.ok(newer.includes("--refill-zones"), newer.join(" "));
  assert.deepEqual(newer.slice(-3), ["--output", "report.json", "board.kicad_pcb"]);
});
