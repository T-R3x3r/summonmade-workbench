import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { createInterface } from "node:readline";
import { test } from "node:test";
import { collect, sendJson, serve, workspace } from "./helpers.mjs";

async function login(t, reply) {
  const api = await serve(t, {
    "GET /.well-known/oauth-authorization-server": (_, res) => sendJson(res, {
      issuer: api.url,
      authorization_endpoint: api.url + "/authorize",
      token_endpoint: api.url + "/token",
      registration_endpoint: api.url + "/register",
      revocation_endpoint: api.url + "/revoke",
    }),
    "POST /register": (_, res) => sendJson(res, { client_id: "desktop" }, 201),
    "GET /authorize": ({ query }, res) => {
      const result = reply ?? { state: query.get("state"), code: "approved" };
      res.writeHead(302, { Location: query.get("redirect_uri") + "?" + new URLSearchParams(result) }).end();
    },
    "POST /token": ({ body }, res) => {
      const refresh = new URLSearchParams(body.toString()).get("grant_type") === "refresh_token";
      sendJson(res, { access_token: refresh ? "renewed" : "original", refresh_token: "private-refresh", expires_in: 3600 });
    },
    "POST /revoke": (_, res) => sendJson(res, {}),
    "GET /api/v1/account": (_, res) => sendJson(res, { id: "agent" }),
  });
  const dir = workspace(t, api.url);
  const child = dir.start("login", "--no-open");
  const done = collect(child);
  let landing;
  for await (const line of createInterface({ input: child.stderr })) {
    if (!line.startsWith(api.url + "/authorize?")) continue;
    const page = await fetch(line, { redirect: "manual" });
    const callback = page.headers.get("location");
    assert.match(callback, /^http:\/\/127\.0\.0\.1:\d+\/callback\?/);
    landing = (await fetch(callback, { redirect: "manual" })).headers.get("location");
  }
  const result = await done;
  assert.equal(landing, api.url + "/connect/done/" + (reply ? "?status=stopped" : ""), result.stderr);
  assert.doesNotMatch(result.stdout + result.stderr, /original|private-refresh/);
  return { ...dir, api, result };
}

test("Browser sign-in binds PKCE to the loopback callback and refreshes only for the issuing server", async (t) => {
  const { api, result, settings, run } = await login(t);
  assert.equal(result.code, 0, result.stderr);
  const [, registration, authorization, exchange, account] = api.received;
  const { query } = authorization;
  const redirect = query.get("redirect_uri");
  assert.deepEqual(registration.json().redirect_uris, [redirect]);
  assert.equal(registration.json().token_endpoint_auth_method, "none");
  assert.equal(query.get("client_id"), "desktop");
  assert.ok(query.get("state").length >= 20);
  assert.equal(query.get("code_challenge_method"), "S256");
  assert.equal(query.get("resource"), api.url + "/mcp");
  const form = new URLSearchParams(exchange.body.toString());
  assert.equal(form.get("code"), "approved");
  assert.equal(form.get("redirect_uri"), redirect);
  assert.equal(form.get("resource"), query.get("resource"));
  assert.equal(createHash("sha256").update(form.get("code_verifier")).digest("base64url"), query.get("code_challenge"));
  assert.equal(account.headers.authorization, "Bearer original");
  const config = JSON.parse(readFileSync(settings));
  assert.equal(config.apiUrl, api.url);
  assert.equal(config.oauth.resource, api.url + "/mcp");
  config.oauth.expiresAt = 0;
  writeFileSync(settings, JSON.stringify(config));
  const other = await serve(t, { "GET /api/v1/orders": (_, res) => sendJson(res, { orders: [] }) });
  assert.equal((await run("orders", "list", "--url", other.url)).code, 0);
  assert.equal(other.received[0].headers.authorization, undefined);
  assert.equal(api.received.length, 5);
  assert.equal((await run("whoami")).code, 0);
  assert.equal(new URLSearchParams(api.received.at(-2).body.toString()).get("refresh_token"), "private-refresh");
  assert.equal(api.received.at(-1).headers.authorization, "Bearer renewed");
  assert.equal(JSON.parse(readFileSync(settings)).oauth.accessToken, "renewed");
  assert.equal((await run("logout")).code, 0);
  assert.equal(api.received.at(-1).path, "/revoke");
  assert.deepEqual(JSON.parse(readFileSync(settings)), { apiUrl: api.url });
  if (process.platform === "win32") {
    const script = [
      "$acl = [System.IO.File]::GetAccessControl($env:SETTINGS)",
      "$rules = @($acl.GetAccessRules($true, $true, [System.Security.Principal.SecurityIdentifier]) | ForEach-Object { @{ sid = $_.IdentityReference.Value; inherited = $_.IsInherited } })",
      "ConvertTo-Json -Compress @{ protected = $acl.AreAccessRulesProtected; user = [System.Security.Principal.WindowsIdentity]::GetCurrent().User.Value; rules = $rules }",
    ].join("\n");
    const acl = JSON.parse(execFileSync("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", script], {
      encoding: "utf8", windowsHide: true, env: { ...process.env, SETTINGS: settings },
    }));
    const rules = [acl.rules].flat();
    assert.ok(acl.protected, JSON.stringify(acl));
    assert.ok(rules.some((rule) => rule.sid === acl.user), JSON.stringify(acl));
    assert.ok(rules.every((rule) => !rule.inherited && [acl.user, "S-1-5-18", "S-1-5-32-544"].includes(rule.sid)), JSON.stringify(acl));
  } else assert.equal(statSync(settings).mode & 0o077, 0);
});

for (const [reply, message] of [
  [{ code: "approved", state: "wrong" }, /answer did not match/],
  [{ error: "access_denied", error_description: "Access refused" }, /Access refused/],
]) {
  test("Sign-in stops before token exchange on " + (reply.error ?? "a state mismatch"), async (t) => {
    const { api, result, settings } = await login(t, reply);
    assert.equal(result.code, 1);
    assert.match(result.stderr, message);
    assert.ok(!existsSync(settings));
    assert.ok(!api.received.some((request) => request.path === "/token"));
  });
}

test("A refresh cannot replace another account's settings", async (t) => {
  const replacement = { apiUrl: "http://127.0.0.1:1" };
  const api = await serve(t, {
    "POST /token": (_, res) => {
      writeFileSync(settings, JSON.stringify(replacement));
      sendJson(res, { access_token: "renewed" });
    },
  });
  const { settings, run } = workspace(t, api.url);
  writeFileSync(settings, JSON.stringify({
    apiUrl: api.url,
    oauth: { accessToken: "expired", expiresAt: 0, refreshToken: "old", clientId: "desktop", resource: api.url + "/mcp", tokenEndpoint: api.url + "/token" },
  }));
  const result = await run("whoami");
  assert.equal(result.code, 1);
  assert.match(result.stderr, /saved sign-in changed/);
  assert.deepEqual(JSON.parse(readFileSync(settings)), replacement);
});
