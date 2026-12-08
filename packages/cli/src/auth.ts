import { spawn } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import type { OAuthTokens } from "./config";

/**
 * Sign-in in the browser: OAuth 2.1 with PKCE (RFC 7636) and a loopback redirect (RFC 8252).
 *
 * The CLI reads the server's metadata at /.well-known/oauth-authorization-server, listens on a free
 * port of 127.0.0.1, and opens the authorization page. The client ID is the address of the CLI's
 * client ID metadata document on the server (/cli/oauth-client.json); a server without such
 * documents gets a dynamic client registration (RFC 7591) instead. The person signs in and allows
 * access; the browser comes back to the loopback address with a code, and the CLI trades the code and
 * the PKCE verifier for an access token and a refresh token.
 */

export const SCOPES = ["openid", "profile", "email", "offline_access", "orders:read", "orders:write"];

export interface AuthServer {
  issuer: string;
  authorization_endpoint: string;
  token_endpoint: string;
  registration_endpoint?: string;
  revocation_endpoint?: string;
  client_id_metadata_document_supported?: boolean;
}

export class AuthError extends Error {}

const base64url = (bytes: Buffer) => bytes.toString("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");

export function pkcePair() {
  const verifier = base64url(randomBytes(32));
  const challenge = base64url(createHash("sha256").update(verifier).digest());
  return { verifier, challenge };
}

export async function discover(base: string): Promise<AuthServer> {
  const response = await fetch(`${base}/.well-known/oauth-authorization-server`, { headers: { Accept: "application/json" } });
  if (!response.ok) throw new AuthError(`${base} does not offer a browser sign-in (HTTP ${response.status}). Use summonmade login --api-key.`);
  return (await response.json()) as AuthServer;
}

/** Opens an address in the default browser. Failures are silent: the CLI prints the address too. */
export function openBrowser(url: string) {
  const [command, args] =
    process.platform === "win32"
      ? ["rundll32", ["url.dll,FileProtocolHandler", url]]
      : process.platform === "darwin"
        ? ["open", [url]]
        : ["xdg-open", [url]];
  try {
    const child = spawn(command, args, { stdio: "ignore", detached: true });
    child.on("error", () => {});
    child.unref();
  } catch {
    // The address is printed for the person to open.
  }
}

const page = (title: string, text: string) => `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${title}</title>
<style>body{font-family:system-ui,sans-serif;background:#f6f1e8;color:#1d1a16;display:grid;place-items:center;min-height:100vh;margin:0}main{max-width:28rem;padding:2rem}h1{font-size:1.6rem;margin:0 0 .5rem}p{line-height:1.5;margin:0}</style>
</head><body><main><h1>${title}</h1><p>${text}</p></main></body></html>`;

async function form(url: string, fields: Record<string, string | undefined>) {
  const body = new URLSearchParams();
  for (const [key, value] of Object.entries(fields)) if (value !== undefined) body.set(key, value);
  const response = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded", Accept: "application/json" },
    body,
  });
  const data = (await response.json().catch(() => ({}))) as Record<string, unknown>;
  if (!response.ok) throw new AuthError(String(data.error_description ?? data.error ?? `HTTP ${response.status}`));
  return data;
}

function tokensFrom(data: Record<string, unknown>, server: AuthServer, clientId: string, resource: string, previous?: OAuthTokens): OAuthTokens {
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

export interface LoginOptions {
  /** Opens the authorization page; the default opens the browser. */
  open?: (url: string) => void;
  /** Prints a line for the person. */
  log?: (line: string) => void;
  /** How long to wait for the browser, in milliseconds. */
  timeoutMs?: number;
}

export async function browserLogin(base: string, options: LoginOptions = {}): Promise<OAuthTokens> {
  const server = await discover(base);
  const { verifier, challenge } = pkcePair();
  const state = base64url(randomBytes(16));
  const resource = `${base}/mcp`;
  let resolveCode: (code: string) => void = () => {};
  let rejectCode: (error: Error) => void = () => {};
  const code = new Promise<string>((resolve, reject) => {
    resolveCode = resolve;
    rejectCode = reject;
  });
  const listener = createServer((request, response) => {
    const url = new URL(request.url ?? "/", "http://127.0.0.1");
    if (url.pathname !== "/callback") {
      response.writeHead(404).end();
      return;
    }
    const error = url.searchParams.get("error");
    const ok = !error && url.searchParams.get("state") === state && url.searchParams.get("code");
    response.writeHead(ok ? 200 : 400, { "Content-Type": "text/html; charset=utf-8", Connection: "close" });
    response.end(
      ok
        ? page("Signed in", "The Summonmade CLI is signed in. You can close this tab and go back to the terminal.")
        : page("Sign-in stopped", "The sign-in did not finish. Go back to the terminal and run summonmade login again."),
    );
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
    (options.log ?? console.error)(`Opening the sign-in page. If the browser does not open, go to:\n${authorize}`);
    (options.open ?? openBrowser)(authorize.toString());
    const timeout = setTimeout(() => rejectCode(new AuthError("The sign-in took too long. Run summonmade login again.")), options.timeoutMs ?? 300_000);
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

/** New tokens from the refresh token. */
export async function refreshTokens(tokens: OAuthTokens): Promise<OAuthTokens> {
  if (!tokens.refreshToken) throw new AuthError("The sign-in has expired. Run summonmade login.");
  const data = await form(tokens.tokenEndpoint, {
    grant_type: "refresh_token",
    refresh_token: tokens.refreshToken,
    client_id: tokens.clientId,
    resource: tokens.resource,
  });
  return tokensFrom(data, { issuer: "", authorization_endpoint: "", token_endpoint: tokens.tokenEndpoint, revocation_endpoint: tokens.revocationEndpoint }, tokens.clientId, tokens.resource, tokens);
}

/** Ends the refresh token on the server. Failures are silent: the local tokens go in any case. */
export async function revokeTokens(tokens: OAuthTokens) {
  if (!tokens.revocationEndpoint || !tokens.refreshToken) return;
  await form(tokens.revocationEndpoint, { token: tokens.refreshToken, token_type_hint: "refresh_token", client_id: tokens.clientId }).catch(() => undefined);
}
