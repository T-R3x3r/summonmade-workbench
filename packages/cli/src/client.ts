import { refreshTokens } from "./auth";
import { apiUrl, type OAuthTokens, readConfig, savedUrl, saveTokens } from "./config";
import type { Operation } from "./spec";
import { version as VERSION } from "../package.json";

export class ApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly body?: unknown,
  ) {
    super(message);
  }
}

interface ClientOptions {
  url?: string;
  apiKey?: string;
  /** The name that order events show for changes from this client. */
  agent?: string;
}

interface CallInput {
  auth?: boolean;
  path?: Record<string, string>;
  query?: Record<string, unknown>;
  json?: unknown;
  bytes?: Uint8Array;
  contentType?: string;
}

type SignIn = { kind: "key"; key: string; from: "flag" | "environment" | "settings" } | { kind: "oauth"; tokens: OAuthTokens } | { kind: "none" };

export class Client {
  readonly url: string;
  private readonly options: ClientOptions;

  constructor(options: ClientOptions = {}) {
    this.options = options;
    this.url = apiUrl(options.url);
  }

  signIn(): SignIn {
    if (this.options.apiKey) return { kind: "key", key: this.options.apiKey, from: "flag" };
    if (process.env.SUMMONMADE_API_KEY) return { kind: "key", key: process.env.SUMMONMADE_API_KEY, from: "environment" };
    const config = readConfig();
    if (savedUrl(config) !== this.url) return { kind: "none" };
    if (config.oauth) return { kind: "oauth", tokens: config.oauth };
    if (config.apiKey) return { kind: "key", key: config.apiKey, from: "settings" };
    return { kind: "none" };
  }

  private async refresh(tokens: OAuthTokens) {
    const refreshed = await refreshTokens(tokens);
    saveTokens(refreshed, tokens);
    return refreshed;
  }

  private async bearer(): Promise<string | undefined> {
    const signIn = this.signIn();
    if (signIn.kind === "key") return signIn.key;
    if (signIn.kind === "oauth") {
      const tokens = signIn.tokens.expiresAt - Date.now() < 60_000 && signIn.tokens.refreshToken ? await this.refresh(signIn.tokens) : signIn.tokens;
      return tokens.accessToken;
    }
    return undefined;
  }

  async send(method: string, path: string, input: Omit<CallInput, "path"> = {}): Promise<Response> {
    const url = new URL(path, `${this.url}/`);
    if (url.origin !== new URL(this.url).origin) throw new ApiError(`${path} is not on ${this.url}. Give a path such as /api/v1/orders.`, 0);
    for (const [key, value] of Object.entries(input.query ?? {}))
      for (const item of Array.isArray(value) ? value : [value])
        if (item !== undefined && item !== null && item !== "") url.searchParams.append(key, String(item));
    const attempt = async (retry: boolean): Promise<Response> => {
      const headers = new Headers({ Accept: "application/json", "User-Agent": `summonmade-cli/${VERSION}` });
      if (this.options.agent) headers.set("Summonmade-Agent", this.options.agent);
      const token = input.auth === false ? undefined : await this.bearer();
      if (token) headers.set("Authorization", `Bearer ${token}`);
      let body: BodyInit | undefined;
      if (input.bytes) {
        headers.set("Content-Type", input.contentType ?? "application/octet-stream");
        body = new Blob([input.bytes as BlobPart]);
      } else if (input.json !== undefined) {
        headers.set("Content-Type", "application/json");
        body = JSON.stringify(input.json);
      }
      let response: Response;
      try {
        response = await fetch(url, { method, headers, body, redirect: "error" });
      } catch (error) {
        const cause = error instanceof Error ? ((error.cause as Error | undefined)?.message ?? error.message) : String(error);
        throw new ApiError(`Cannot reach ${this.url}: ${cause}`, 0);
      }
      if (token && response.status === 401 && retry) {
        const signIn = this.signIn();
        if (signIn.kind === "oauth" && signIn.tokens.refreshToken) {
          await this.refresh(signIn.tokens);
          return attempt(false);
        }
      }
      if (!response.ok) {
        const type = response.headers.get("Content-Type") ?? "";
        const data = type.includes("json") ? ((await response.json().catch(() => undefined)) as Record<string, unknown> | undefined) : undefined;
        if (token && JSON.stringify(data)?.includes(token)) throw new ApiError(`The API rejected the request (HTTP ${response.status}). Check the sign-in.`, response.status);
        let message = String(data?.detail ?? data?.title ?? data?.error ?? `HTTP ${response.status} ${response.statusText}`);
        if (response.status === 401 && this.signIn().kind === "none") message = `${message} Run summonmade login --url ${this.url} first.`;
        throw new ApiError(message, response.status, data);
      }
      return response;
    };
    return attempt(true);
  }

  async call(op: Operation, input: CallInput = {}): Promise<unknown> {
    const path = op.path.replace(/\{(\w+)\}/g, (_, name: string) => {
      const value = input.path?.[name];
      if (value === undefined || value === "") throw new ApiError(`${op.id} needs ${name}.`, 0);
      if (value === "." || value === "..") throw new ApiError(`Choose a different ${name}. A path segment cannot be . or ..`, 0);
      return encodeURIComponent(value);
    });
    const response = await this.send(op.method, path, input);
    if (op.binaryResponse) return new Uint8Array(await response.arrayBuffer());
    const text = await response.text();
    return text ? JSON.parse(text) : null;
  }
}
