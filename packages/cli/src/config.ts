import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { closeSync, mkdirSync, openSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";

const DEFAULT_URL = "https://summonmade.com";

export interface OAuthTokens {
  accessToken: string;
  refreshToken?: string;
  /** Milliseconds since 1970. */
  expiresAt: number;
  clientId: string;
  scope?: string;
  tokenEndpoint: string;
  revocationEndpoint?: string;
  resource: string;
}

interface Config {
  apiKey?: string;
  /** The server of the saved sign-in; absent for https://summonmade.com. */
  apiUrl?: string;
  oauth?: OAuthTokens;
}

const configDir = () => process.env.SUMMONMADE_HOME || join(homedir(), ".summonmade");
export const configPath = () => join(configDir(), "config.json");

export function readConfig(): Config {
  try {
    const data = JSON.parse(readFileSync(configPath(), "utf8"));
    return data && typeof data === "object" && !Array.isArray(data) ? (data as Config) : {};
  } catch {
    return {};
  }
}

export function saveSecret(value: string) {
  mkdirSync(configDir(), { recursive: true, mode: 0o700 });
  const temporary = resolve(configDir(), `${randomUUID()}.key`);
  const fd = openSync(temporary, "wx", 0o600);
  try {
    try {
      // Windows ignores POSIX modes. Restrict the empty file before writing credentials.
      if (process.platform === "win32") {
        const system = join(process.env.SystemRoot ?? "C:\\Windows", "System32");
        const user = execFileSync(join(system, "whoami.exe"), ["/user", "/fo", "csv", "/nh"], { encoding: "utf8", windowsHide: true });
        const sid = /S-1-\d+(?:-\d+)+/.exec(user)?.[0];
        if (!sid) throw new Error("Cannot identify the Windows account. Check the account permissions.");
        execFileSync(join(system, "icacls.exe"), [temporary, "/inheritance:r", "/grant:r", `*${sid}:F`], { windowsHide: true });
      }
      writeFileSync(fd, `${value}\n`);
    } finally {
      closeSync(fd);
    }
    return temporary;
  } catch (error) {
    rmSync(temporary, { force: true });
    throw error;
  }
}

function writeConfig(config: Config) {
  const temporary = saveSecret(JSON.stringify(config, null, 2));
  try {
    renameSync(temporary, configPath());
  } catch (error) {
    rmSync(temporary, { force: true });
    throw error;
  }
}

export function saveSignIn(url: string, signIn: { apiKey: string } | { oauth: OAuthTokens }) {
  writeConfig({ ...signIn, apiUrl: url === DEFAULT_URL ? undefined : url });
}

export function saveTokens(oauth: OAuthTokens, previous: OAuthTokens) {
  const config = readConfig();
  if (config.oauth?.accessToken !== previous.accessToken || oauth.resource !== `${savedUrl(config)}/mcp`)
    throw new Error("The saved sign-in changed. Run the command again.");
  writeConfig({ apiUrl: config.apiUrl, oauth });
}

export const removeSignIn = () => writeConfig({ apiUrl: readConfig().apiUrl });

export const savedUrl = (config: Config) => trim(config.apiUrl || DEFAULT_URL);

export const apiUrl = (override?: string) => trim(override || process.env.SUMMONMADE_API_URL || savedUrl(readConfig()));

const trim = (url: string) => url.replace(/\/+$/, "");

export const keyHint = (key: string) => (key.length > 12 ? `${key.slice(0, 7)}…${key.slice(-4)}` : "…");
