/**
 * The web host reads a folder that a website serves: only the files in files.json, each file once.
 */
import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import { webHost } from "../src/web";

const FILES = {
  files: [
    { path: "electronics/board.kicad_pcb", bytes: 11 },
    { path: "assembly.md", bytes: 9 },
    { path: "renders/top.webp", bytes: 4 },
    { path: "production/part.stl", bytes: 3 },
  ],
};
const BODIES: Record<string, string> = {
  "/site/folder/files.json": JSON.stringify(FILES),
  "/site/folder/electronics/board.kicad_pcb": "(kicad_pcb)",
  "/site/folder/assembly.md": "# A guide",
  "/site/folder/renders/top.webp": "webp",
  "/site/folder/production/part.stl": "stl",
};

const realFetch = globalThis.fetch;
let requests: string[] = [];
let failing = new Set<string>();
function serve() {
  requests = [];
  failing = new Set();
  globalThis.fetch = (async (input: string | URL | Request) => {
    const url = String(input);
    requests.push(url);
    if (failing.has(url)) return new Response("", { status: 503 });
    const body = BODIES[url];
    return body === undefined ? new Response("", { status: 404 }) : new Response(body);
  }) as typeof fetch;
}
afterEach(() => {
  globalThis.fetch = realFetch;
});

test("lists the design files of the folder in path order, with their kinds", async () => {
  serve();
  const host = webHost("/site/folder/");
  assert.equal(await host.startFolder(), "/site/folder");
  const files = await host.listDesignFiles("/site/folder");
  assert.deepEqual(
    files.map((f) => [f.rel, f.kind, f.bytes]),
    [
      ["assembly.md", "guide", 9],
      ["electronics/board.kicad_pcb", "kicad-board", 11],
      ["production/part.stl", "mesh", 3],
    ],
  );
  assert.equal(files[1]?.path, "/site/folder/electronics/board.kicad_pcb");
});

test("reads a listed file once, and knows an unlisted file without a request", async () => {
  serve();
  const host = webHost("/site/folder");
  const [a, b] = await Promise.all([host.readText("/site/folder/assembly.md"), host.readText("/site/folder/assembly.md")]);
  assert.equal(a, "# A guide");
  assert.equal(b, "# A guide");
  assert.deepEqual(await host.readBytes("/site/folder/assembly.md"), new TextEncoder().encode("# A guide"));
  assert.equal(await host.readTextIfExists("/site/folder/electronics/board.kicad_sch"), undefined);
  assert.deepEqual(requests, ["/site/folder/files.json", "/site/folder/assembly.md"]);
});

test("refuses a path outside the folder", async () => {
  serve();
  const host = webHost("/site/folder");
  await assert.rejects(host.readText("/site/other/assembly.md"), /assembly\.md is not in this folder\./);
  await assert.rejects(host.readText("/site/folder/../folder/assembly.md"), /is not in this folder\./);
  assert.deepEqual(requests, ["/site/folder/files.json"]);
});

test("a failed read gives the next step, and the next read tries again", async () => {
  serve();
  const host = webHost("/site/folder");
  failing.add("/site/folder/production/part.stl");
  await assert.rejects(host.readBytes("/site/folder/production/part.stl"), /production\/part\.stl could not be read \(HTTP 503\)\. Reload the page\./);
  failing.clear();
  assert.deepEqual(await host.readBytes("/site/folder/production/part.stl"), new TextEncoder().encode("stl"));
});
