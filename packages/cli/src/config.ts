import { chmodSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

/**
 * The settings of the CLI in ~/.summonmade/config.json (SUMMONMADE_HOME moves the folder). The file
 * holds the API key or the OAuth tokens of the browser sign-in, and the API address. Only its owner
 * can read the file (mode 600 on macOS and Linux).
 */

export const DEFAULT_URL = "https://summonmade.com";

export interface OAuthTokens {
  accessToken: string;
  refreshToken?: string;
  /** Milliseconds since 1970 when the access token stops working. */
  expiresAt: number;
  clientId: string;
  scope?: string;
  tokenEndpoint: string;
  revocationEndpoint?: string;
  /** The resource that the token is for (the MCP address of the server). */
  resource: string;
}

export interface Config {
  apiKey?: string;
  apiUrl?: string;
  oauth?: OAuthTokens;
}

export const configDir = () => process.env.SUMMONMADE_HOME || join(homedir(), ".summonmade");
export const configPath = () => join(configDir(), "config.json");

export function readConfig(): Config {
  try {
    const data = JSON.parse(readFileSync(configPath(), "utf8"));
    return data && typeof data === "object" ? (data as Config) : {};
  } catch {
    return {};
  }
}

/** Changes settings; a value of undefined removes the setting. Returns the new settings. */
export function writeConfig(changes: Partial<Config>): Config {
  const next: Record<string, unknown> = { ...readConfig() };
  for (const [key, value] of Object.entries(changes)) {
    if (value === undefined) delete next[key];
    else next[key] = value;
  }
  mkdirSync(configDir(), { recursive: true });
  const temporary = `${configPath()}.${process.pid}.tmp`;
  writeFileSync(temporary, `${JSON.stringify(next, null, 2)}\n`, { mode: 0o600 });
  renameSync(temporary, configPath());
  try {
    chmodSync(configPath(), 0o600);
  } catch {
    // Windows keeps the file in the user's profile folder, which other users cannot read.
  }
  return next as Config;
}

/** The API address: the flag, SUMMONMADE_API_URL, the settings, or https://summonmade.com. */
export function apiUrl(override?: string): string {
  return (override || process.env.SUMMONMADE_API_URL || readConfig().apiUrl || DEFAULT_URL).replace(/\/+$/, "");
}

/** The first and last characters of a key, for messages. */
export const keyHint = (key: string) => (key.length > 12 ? `${key.slice(0, 7)}…${key.slice(-4)}` : "…");
