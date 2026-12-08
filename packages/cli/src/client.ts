import { refreshTokens } from "./auth";
import { apiUrl, readConfig, writeConfig, type OAuthTokens } from "./config";
import type { Operation } from "./spec";
import { VERSION } from "./version";

/**
 * The HTTP client of the summonmade.com API. A request carries, in this order: the API key of the
 * --api-key flag, SUMMONMADE_API_KEY, or the sign-in in ~/.summonmade/config.json (OAuth tokens of
 * the browser sign-in, which the client refreshes, or an API key).
 */

export class ApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly body?: unknown,
  ) {
    super(message);
  }
}

export interface ClientOptions {
  url?: string;
  apiKey?: string;
  /** The name that order events show for changes from this client. */
  agent?: string;
}

export interface CallInput {
  path?: Record<string, string>;
  query?: Record<string, unknown>;
  json?: unknown;
  bytes?: Uint8Array;
  contentType?: string;
}

export type SignIn = { kind: "key"; key: string; from: "flag" | "environment" | "settings" } | { kind: "oauth"; tokens: OAuthTokens } | { kind: "none" };

export class Client {
  readonly url: string;
  private readonly options: ClientOptions;
  private tokens?: OAuthTokens;

  constructor(options: ClientOptions = {}) {
    this.options = options;
    this.url = apiUrl(options.url);
  }

  signIn(): SignIn {
    if (this.options.apiKey) return { kind: "key", key: this.options.apiKey, from: "flag" };
    if (process.env.SUMMONMADE_API_KEY) return { kind: "key", key: process.env.SUMMONMADE_API_KEY, from: "environment" };
    const config = readConfig();
    if (config.oauth) return { kind: "oauth", tokens: this.tokens ?? config.oauth };
    if (config.apiKey) return { kind: "key", key: config.apiKey, from: "settings" };
    return { kind: "none" };
  }

  private async refresh(tokens: OAuthTokens) {
    this.tokens = await refreshTokens(tokens);
    writeConfig({ oauth: this.tokens });
    return this.tokens;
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

  /** Sends one request and returns the response; HTTP errors become an ApiError. */
  async send(method: string, path: string, input: Omit<CallInput, "path"> & { auth?: boolean } = {}): Promise<Response> {
    const url = new URL(path, `${this.url}/`);
    for (const [key, value] of Object.entries(input.query ?? {}))
      if (value !== undefined && value !== null && value !== "") url.searchParams.set(key, String(value));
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
        response = await fetch(url, { method, headers, body });
      } catch (error) {
        const cause = error instanceof Error ? ((error.cause as Error | undefined)?.message ?? error.message) : String(error);
        throw new ApiError(`Cannot reach ${this.url}: ${cause}`, 0);
      }
      if (response.status === 401 && retry) {
        const signIn = this.signIn();
        if (signIn.kind === "oauth" && signIn.tokens.refreshToken) {
          await this.refresh(signIn.tokens);
          return attempt(false);
        }
      }
      if (!response.ok) {
        const type = response.headers.get("Content-Type") ?? "";
        const data = type.includes("json") ? ((await response.json().catch(() => undefined)) as Record<string, unknown> | undefined) : undefined;
        let message = String(data?.detail ?? data?.title ?? data?.error ?? `HTTP ${response.status} ${response.statusText}`);
        if (response.status === 401 && this.signIn().kind === "none") message = `${message} Run summonmade login first.`;
        throw new ApiError(message, response.status, data);
      }
      return response;
    };
    return attempt(true);
  }

  /** Calls an API operation: fills the path, sends the query and body, and reads JSON or the file. */
  async call(op: Operation, input: CallInput = {}): Promise<unknown> {
    const path = op.path.replace(/\{(\w+)\}/g, (_, name: string) => {
      const value = input.path?.[name];
      if (value === undefined || value === "") throw new ApiError(`${op.id} needs ${name}.`, 0);
      return encodeURIComponent(value);
    });
    const response = await this.send(op.method, path, input);
    if (op.binaryResponse) return new Uint8Array(await response.arrayBuffer());
    const text = await response.text();
    return text ? JSON.parse(text) : null;
  }
}
