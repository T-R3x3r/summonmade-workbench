import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { after, before, test } from "node:test";
import { browserLogin } from "../src/auth";
import { Client } from "../src/client";
import { readConfig, writeConfig } from "../src/config";
import { operation } from "../src/spec";
import { freshHome, mockServer, sendJson } from "./helpers";

const challenges = new Map<string, { challenge: string; redirect: string; resource: string }>();
let issued = 0;
let server: Awaited<ReturnType<typeof mockServer>>;

const s256 = (verifier: string) => createHash("sha256").update(verifier).digest("base64url");

before(async () => {
  freshHome();
  server = await mockServer({
    "GET /.well-known/oauth-authorization-server": (_req, res) =>
      sendJson(res, {
        issuer: server.url,
        authorization_endpoint: `${server.url}/authorize`,
        token_endpoint: `${server.url}/token`,
        registration_endpoint: `${server.url}/register`,
        revocation_endpoint: `${server.url}/revoke`,
        client_id_metadata_document_supported: true,
      }),
    "POST /register": (req, res) => {
      const body = req.json();
      assert.equal(body.token_endpoint_auth_method, "none");
      assert.match(body.redirect_uris[0], /^http:\/\/127\.0\.0\.1:\d+\/callback$/);
      sendJson(res, { client_id: "client_1" }, 201);
    },
    "GET /authorize": (req, res) => {
      assert.equal(req.query.get("code_challenge_method"), "S256");
      assert.equal(req.query.get("client_id"), "client_1");
      const code = `code_${challenges.size + 1}`;
      challenges.set(code, { challenge: req.query.get("code_challenge")!, redirect: req.query.get("redirect_uri")!, resource: req.query.get("resource")! });
      res.writeHead(302, { Location: `${req.query.get("redirect_uri")}?code=${code}&state=${req.query.get("state")}` }).end();
    },
    "POST /token": (req, res) => {
      const form = new URLSearchParams(req.body.toString());
      if (form.get("grant_type") === "authorization_code") {
        const stored = challenges.get(form.get("code")!);
        if (!stored || s256(form.get("code_verifier")!) !== stored.challenge || form.get("redirect_uri") !== stored.redirect) return sendJson(res, { error: "invalid_grant" }, 400);
      } else if (form.get("grant_type") !== "refresh_token" || form.get("refresh_token") !== "refresh_1") return sendJson(res, { error: "invalid_grant" }, 400);
      issued++;
      sendJson(res, { access_token: `access_${issued}`, refresh_token: "refresh_1", expires_in: 3600, scope: "orders:read orders:write", token_type: "Bearer" });
    },
    "POST /revoke": (_req, res) => res.writeHead(200).end(),
    "GET /api/v1/account": (req, res) => {
      if (req.headers.authorization !== `Bearer access_${issued}`) return sendJson(res, { title: "Unauthorized" }, 401);
      sendJson(res, { id: "acc_1", email: "person@example.com", status: "claimed" });
    },
  });
});
after(() => server.close());

/** The addresses that the loopback address sent the browser to. */
const landed: string[] = [];

/** Plays the browser: opens the authorization page and follows the redirect to the loopback address. */
const browser = (url: string) => {
  void (async () => {
    const page = await fetch(url, { redirect: "manual" });
    const back = await fetch(page.headers.get("location")!, { redirect: "manual" });
    landed.push(back.headers.get("location") ?? "");
  })();
};

test("the browser sign-in trades the code and the PKCE verifier for tokens", async () => {
  const tokens = await browserLogin(server.url, { open: browser, log: () => {}, timeoutMs: 10_000 });
  assert.deepEqual(landed, [`${server.url}/connect/done/`]);
  assert.equal(tokens.accessToken, "access_1");
  assert.equal(tokens.refreshToken, "refresh_1");
  assert.equal(tokens.clientId, "client_1");
  assert.equal(tokens.resource, `${server.url}/mcp`);
  assert.equal(challenges.get("code_1")?.resource, `${server.url}/mcp`);
  writeConfig({ oauth: tokens });
});

test("the client sends the access token and refreshes the token before it expires", async () => {
  const client = new Client({ url: server.url });
  const account = (await client.call(operation("getAccount"))) as { id: string };
  assert.equal(account.id, "acc_1");
  writeConfig({ oauth: { ...readConfig().oauth!, expiresAt: Date.now() - 1000 } });
  const again = new Client({ url: server.url });
  await again.call(operation("getAccount"));
  assert.equal(readConfig().oauth?.accessToken, "access_2");
});

test("a refused sign-in stops with a message", async () => {
  let stopped: Promise<Response> | undefined;
  const refuse = (url: string) => {
    const redirect = new URL(url).searchParams.get("redirect_uri")!;
    stopped = fetch(`${redirect}?error=access_denied&error_description=The+person+said+no`, { redirect: "manual" });
  };
  await assert.rejects(browserLogin(server.url, { open: refuse, log: () => {}, timeoutMs: 10_000 }), /The person said no/);
  assert.equal((await stopped)?.headers.get("location"), `${server.url}/connect/done/?status=stopped`);
});
