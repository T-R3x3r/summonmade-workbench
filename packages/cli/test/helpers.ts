import { mkdtempSync } from "node:fs";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { main } from "../src/main";

/** A new settings folder for the CLI, so tests never read or write ~/.summonmade. */
export function freshHome() {
  const home = mkdtempSync(join(tmpdir(), "summonmade-test-"));
  process.env.SUMMONMADE_HOME = home;
  delete process.env.SUMMONMADE_API_KEY;
  delete process.env.SUMMONMADE_API_URL;
  return home;
}

/** Runs the CLI in this process and returns the exit code with the output and the error text. */
export async function run(...argv: string[]) {
  let stdout = "";
  let stderr = "";
  const code = await main(["--no-color", ...argv], {
    out: (data) => {
      stdout += typeof data === "string" ? data : Buffer.from(data).toString("utf8");
    },
    err: (text) => {
      stderr += text;
    },
  });
  return { code, stdout, stderr, json: () => JSON.parse(stdout) };
}

export interface Received {
  method: string;
  path: string;
  query: URLSearchParams;
  headers: IncomingMessage["headers"];
  body: Buffer;
  json(): any;
}

type Handler = (request: Received, response: ServerResponse) => unknown;

/** An HTTP server on 127.0.0.1 that answers by "METHOD /path" and keeps every request. */
export async function mockServer(routes: Record<string, Handler>) {
  const received: Received[] = [];
  const server = createServer(async (req, res) => {
    const chunks: Buffer[] = [];
    for await (const chunk of req) chunks.push(chunk as Buffer);
    const url = new URL(req.url ?? "/", "http://127.0.0.1");
    const body = Buffer.concat(chunks);
    const request: Received = { method: req.method ?? "GET", path: url.pathname, query: url.searchParams, headers: req.headers, body, json: () => JSON.parse(body.toString("utf8")) };
    received.push(request);
    const handler = routes[`${request.method} ${request.path}`];
    if (!handler) {
      res.writeHead(404, { "Content-Type": "application/problem+json" }).end(JSON.stringify({ title: "Not found", detail: `No route ${request.method} ${request.path}.` }));
      return;
    }
    await handler(request, res);
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  return { url, received, close: () => new Promise<void>((resolve) => server.close(() => resolve())) };
}

export const sendJson = (res: ServerResponse, data: unknown, status = 200) => res.writeHead(status, { "Content-Type": "application/json" }).end(JSON.stringify(data));
