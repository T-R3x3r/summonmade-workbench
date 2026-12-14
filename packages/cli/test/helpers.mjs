import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtempSync, rmSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { crc32, deflateRawSync } from "node:zlib";

export const bin = resolve(import.meta.dirname, "../dist/summonmade.mjs");
export const fixtures = resolve(import.meta.dirname, "../../core/test/fixtures");
export const board = resolve(import.meta.dirname, "../../pcb/examples/led-board.board.json");

export function workspace(t, url = "http://127.0.0.1:1") {
  const home = mkdtempSync(join(tmpdir(), "summonmade-"));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  const env = { ...process.env, SUMMONMADE_HOME: home, SUMMONMADE_API_URL: url, NO_COLOR: "1" };
  delete env.SUMMONMADE_AGENT;
  delete env.SUMMONMADE_API_KEY;
  delete env.KICAD_CLI;
  const start = (...args) => spawn(process.execPath, [bin, ...args], { cwd: home, env, timeout: 30000, windowsHide: true });
  const run = (...args) => collect(start(...args));
  return { home, env, start, run, settings: join(home, "config.json") };
}

export async function collect(child, input = "") {
  let stdout = "";
  let stderr = "";
  child.stdout.setEncoding("utf8").on("data", (chunk) => { stdout += chunk; });
  child.stderr.setEncoding("utf8").on("data", (chunk) => { stderr += chunk; });
  child.stdin.end(input);
  const [code, signal] = await once(child, "close");
  if (signal) throw new Error("CLI stopped with " + signal + ". " + stderr);
  return { code, stdout, stderr, json: () => JSON.parse(stdout) };
}

/** Answers by "METHOD /path" and keeps every request. */
export async function serve(t, routes) {
  const received = [];
  const server = createServer(async (req, res) => {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const url = new URL(req.url ?? "/", "http://127.0.0.1");
    const body = Buffer.concat(chunks);
    const request = { method: req.method ?? "GET", path: url.pathname, query: url.searchParams, headers: req.headers, body, json: () => JSON.parse(body.toString("utf8")) };
    received.push(request);
    const handler = routes[`${request.method} ${request.path}`];
    if (!handler) {
      res.writeHead(404, { "Content-Type": "application/problem+json" }).end(JSON.stringify({ title: "Not found", detail: `No route ${request.method} ${request.path}.` }));
      return;
    }
    await handler(request, res);
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const url = `http://127.0.0.1:${server.address().port}`;
  t.after(() => server.close());
  return { url, received };
}

export const sendJson = (res, data, status = 200) => res.writeHead(status, { "Content-Type": "application/json" }).end(JSON.stringify(data));

/** ZIP archives for malformed headers and compressed input. With `shared`, every entry points to the data of the first entry; `offsets` replaces the local-header offsets. */
export function zipOf(files, options = {}) {
  const parts = [];
  const compressed = [];
  const central = [];
  const offsets = [];
  let at = 0;
  const header = (size, fill) => {
    const bytes = new Uint8Array(size);
    fill(new DataView(bytes.buffer));
    return bytes;
  };
  files.forEach(([name, text], i) => {
    if (options.shared && i > 0) {
      offsets.push(offsets[0]);
      return;
    }
    const nameBytes = Buffer.from(name);
    const data = deflateRawSync(text);
    compressed.push(data.length);
    offsets.push(at);
    parts.push(
      header(30, (v) => {
        v.setUint32(0, 0x04034b50, true);
        v.setUint16(4, 20, true);
        v.setUint16(8, 8, true);
        v.setUint32(14, crc32(text), true);
        v.setUint32(18, data.length, true);
        v.setUint32(22, Buffer.byteLength(text), true);
        v.setUint16(26, nameBytes.length, true);
      }),
      nameBytes,
      data,
    );
    at += 30 + nameBytes.length + data.length;
  });
  const directory = at;
  files.forEach(([name, text], i) => {
    const nameBytes = Buffer.from(name);
    const source = options.shared ? files[0][1] : text;
    central.push(
      header(46, (v) => {
        v.setUint32(0, 0x02014b50, true);
        v.setUint16(4, 20, true);
        v.setUint16(6, 20, true);
        v.setUint16(10, 8, true);
        v.setUint32(16, crc32(source), true);
        v.setUint32(20, compressed[options.shared ? 0 : i], true);
        v.setUint32(24, Buffer.byteLength(source), true);
        v.setUint16(28, nameBytes.length, true);
        v.setUint32(42, options.offsets?.[i] ?? offsets[i], true);
      }),
      nameBytes,
    );
    at += 46 + nameBytes.length;
  });
  const end = header(22, (v) => {
    v.setUint32(0, 0x06054b50, true);
    v.setUint16(8, files.length, true);
    v.setUint16(10, files.length, true);
    v.setUint32(12, at - directory, true);
    v.setUint32(16, directory, true);
  });
  return Buffer.concat([...parts, ...central, end]);
}
