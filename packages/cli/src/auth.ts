import { spawn } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { join } from "node:path";
import type { OAuthTokens } from "./config";

const SCOPES = ["openid", "profile", "email", "offline_access", "orders:read", "orders:write"];

interface AuthServer {
  authorization_endpoint: string;
  token_endpoint: string;
  registration_endpoint?: string;
  revocation_endpoint?: string;
  client_id_metadata_document_supported?: boolean;
}

export class AuthError extends Error {}

function pkcePair() {
  const verifier = randomBytes(32).toString("base64url");
  const challenge = createHash("sha256").update(verifier).digest("base64url");
  return { verifier, challenge };
}

async function discover(base: string): Promise<AuthServer> {
  const response = await fetch(`${base}/.well-known/oauth-authorization-server`, { redirect: "error", signal: AbortSignal.timeout(30_000), headers: { Accept: "application/json" } });
  if (!response.ok) throw new AuthError(`${base} does not offer a browser sign-in (HTTP ${response.status}). Use summonmade login --api-key.`);
  const server = (await response.json()) as AuthServer;
  if (!server.authorization_endpoint || !server.token_endpoint) throw new AuthError("The server has no sign-in address. Check the API address.");
  for (const endpoint of [server.authorization_endpoint, server.token_endpoint, server.registration_endpoint, server.revocation_endpoint]) {
    if (endpoint && new URL(endpoint).origin !== new URL(base).origin)
      throw new AuthError("The sign-in address belongs to a different server. Check the API address.");
  }
  return server;
}

/** Failures are silent: the CLI prints the address too. Windows gets the full path, because a bare name runs a program of the current folder first. */
export function openBrowser(url: string) {
  if (!/^https?:\/\//i.test(url)) throw new AuthError("The browser needs an HTTP or HTTPS address. Check the server address.");
  const [command, args] =
    process.platform === "win32"
      ? [join(process.env.SystemRoot ?? "C:\\Windows", "System32", "rundll32.exe"), ["url.dll,FileProtocolHandler", url]]
      : process.platform === "darwin"
        ? ["open", [url]]
        : ["xdg-open", [url]];
  try {
    const child = spawn(command, args, { stdio: "ignore", detached: true });
    child.on("error", () => {});
    child.unref();
  } catch {}
}

async function form(url: string, fields: Record<string, string | undefined>) {
  const body = new URLSearchParams();
  for (const [key, value] of Object.entries(fields)) if (value !== undefined) body.set(key, value);
  const response = await fetch(url, {
    redirect: "error",
    signal: AbortSignal.timeout(30_000),
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded", Accept: "application/json" },
    body,
  });
  const data = (await response.json().catch(() => ({}))) as Record<string, unknown>;
  if (!response.ok) throw new AuthError(`The server refused the sign-in (HTTP ${response.status}). Run summonmade login again.`);
  return data;
}

function tokensFrom(data: Record<string, unknown>, server: Pick<AuthServer, "token_endpoint" | "revocation_endpoint">, clientId: string, resource: string, previous?: OAuthTokens): OAuthTokens {
  if (typeof data.access_token !== "string") throw new AuthError("The server sent no access token.");
  return {
    accessToken: data.access_token,
    refreshToken: typeof data.refresh_token === "string" ? data.refresh_token : previous?.refreshToken,
    expiresAt: Date.now() + Number(data.expires_in ?? 3600) * 1000,
    clientId,
    scope: typeof data.scope === "string" ? data.scope : previous?.scope,
    tokenEndpoint: server.token_endpoint,
    revocationEndpoint: server.revocation_endpoint,
    resource,
  };
}

export async function browserLogin(base: string, log: (line: string) => void, open: boolean): Promise<OAuthTokens> {
  const server = await discover(base);
  const { verifier, challenge } = pkcePair();
  const state = randomBytes(16).toString("base64url");
  const resource = `${base}/mcp`;
  let resolveCode: (code: string) => void = () => {};
  let rejectCode: (error: Error) => void = () => {};
  const code = new Promise<string>((resolve, reject) => {
    resolveCode = resolve;
    rejectCode = reject;
  });
  const listener = createServer((request, response) => {
    const url = URL.parse(request.url ?? "/", "http://127.0.0.1");
    if (url?.pathname !== "/callback") {
      response.writeHead(404).end();
      return;
    }
    const error = url.searchParams.get("error");
    const ok = !error && url.searchParams.get("state") === state && url.searchParams.get("code");
    response.writeHead(302, { Location: `${base}/connect/done/${ok ? "" : "?status=stopped"}`, Connection: "close" }).end();
    if (ok) resolveCode(url.searchParams.get("code")!);
    else rejectCode(new AuthError(error ? `The sign-in stopped: ${url.searchParams.get("error_description") ?? error}.` : "The sign-in answer did not match. Try again."));
  });
  await new Promise<void>((resolve) => listener.listen(0, "127.0.0.1", resolve));
  const redirectUri = `http://127.0.0.1:${(listener.address() as AddressInfo).port}/callback`;
  try {
    let clientId = `${base}/cli/oauth-client.json`;
    if (!(server.client_id_metadata_document_supported && base.startsWith("https://"))) {
      if (!server.registration_endpoint) throw new AuthError(`${base} has no client registration. Use summonmade login --api-key.`);
      const response = await fetch(server.registration_endpoint, {
        redirect: "error",
        signal: AbortSignal.timeout(30_000),
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          client_name: "Summonmade CLI",
          redirect_uris: [redirectUri],
          grant_types: ["authorization_code", "refresh_token"],
          response_types: ["code"],
          token_endpoint_auth_method: "none",
          application_type: "native",
          scope: SCOPES.join(" "),
        }),
      });
      const data = (await response.json().catch(() => ({}))) as { client_id?: string; error_description?: string };
      if (!response.ok || !data.client_id) throw new AuthError(`The client registration failed: ${data.error_description ?? `HTTP ${response.status}`}.`);
      clientId = data.client_id;
    }
    const authorize = new URL(server.authorization_endpoint);
    for (const [key, value] of Object.entries({
      response_type: "code",
      client_id: clientId,
      redirect_uri: redirectUri,
      scope: SCOPES.join(" "),
      state,
      code_challenge: challenge,
      code_challenge_method: "S256",
      resource,
    }))
      authorize.searchParams.set(key, value);
    log(`${open ? "Opening the sign-in page. If the browser does not open, go to:" : "Open this link to sign in."}\n${authorize}`);
    if (open) openBrowser(authorize.toString());
    const timeout = setTimeout(() => rejectCode(new AuthError("The sign-in took too long. Run summonmade login again.")), 300_000);
    try {
      const received = await code;
      const data = await form(server.token_endpoint, {
        grant_type: "authorization_code",
        code: received,
        redirect_uri: redirectUri,
        client_id: clientId,
        code_verifier: verifier,
        resource,
      });
      return tokensFrom(data, server, clientId, resource);
    } finally {
      clearTimeout(timeout);
    }
  } finally {
    listener.close();
    listener.closeAllConnections();
  }
}

export async function refreshTokens(tokens: OAuthTokens): Promise<OAuthTokens> {
  if (!tokens.refreshToken) throw new AuthError("The sign-in has expired. Run summonmade login.");
  const data = await form(tokens.tokenEndpoint, {
    grant_type: "refresh_token",
    refresh_token: tokens.refreshToken,
    client_id: tokens.clientId,
    resource: tokens.resource,
  });
  return tokensFrom(data, { token_endpoint: tokens.tokenEndpoint, revocation_endpoint: tokens.revocationEndpoint }, tokens.clientId, tokens.resource, tokens);
}

/** Failures are silent: the local tokens go in any case. */
export async function revokeTokens(tokens: OAuthTokens) {
  if (!tokens.revocationEndpoint || !tokens.refreshToken) return;
  await form(tokens.revocationEndpoint, { token: tokens.refreshToken, token_type_hint: "refresh_token", client_id: tokens.clientId }).catch(() => undefined);
}
