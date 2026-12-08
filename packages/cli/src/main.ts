import { readValue } from "./api-input";
import { type Args, bool, flag, parseArgs, UsageError } from "./args";
import { AuthError } from "./auth";
import { ApiError, Client } from "./client";
import { type Command, commands, type Ctx, findCommand } from "./commands";
import { bold, dim, plain, red, setColor } from "./output";
import { apiVersion } from "./spec";
import { VERSION } from "./version";

/**
 * The entry point of the `summonmade` command: reads the global flags, finds the command, runs the
 * command and turns errors into messages and exit codes. Exit codes: 0 done, 1 a check failed or
 * the API refused, 2 the command line is wrong, 3 the wait of `orders wait` ended before the price.
 */

export const GLOBAL_FLAGS: [string, string][] = [
  ["--json", "Print JSON for scripts and agents."],
  ["--url <address>", "The API address; https://summonmade.com by default (or SUMMONMADE_API_URL)."],
  ["--api-key <key>", "Use this API key (or SUMMONMADE_API_KEY) instead of the saved sign-in."],
  ["--agent <name>", "The name that order events show for changes (or SUMMONMADE_AGENT)."],
  ["--no-color", "Print without colors (or NO_COLOR)."],
  ["-q, --quiet", "Print no notes, only results."],
  ["-h, --help", "Show help."],
  ["-v, --version", "Show the version."],
];
const GLOBAL_NAMES = ["json", "url", "api-key", "agent", "color", "quiet", "help", "version"];

export const GROUPS = ["Sign-in", "Orders", "Designs", "Keys and webhooks", "Local", "Agents", "API"];

const pad = (rows: [string, string][]) => {
  const width = Math.min(34, Math.max(...rows.map(([left]) => left.length)));
  return rows.map(([left, right]) => `  ${left.padEnd(width)}  ${dim(right)}`).join("\n");
};

const usageOf = (c: Command) => `summonmade ${c.words.join(" ")}${c.usage ? ` ${c.usage}` : ""}`;

function mainHelp(): string {
  const sections = GROUPS.map((group) => {
    const rows = commands.filter((c) => c.group === group).map((c) => [`${c.words.join(" ")}${c.usage ? ` ${c.usage}` : ""}`, firstSentence(c.summary)] as [string, string]);
    return rows.length ? `${bold(group)}\n${pad(rows)}` : "";
  }).filter(Boolean);
  return [
    `${bold("summonmade")} ${dim(VERSION)}  Order custom hardware from the terminal, and check design files on this computer.`,
    "",
    `${bold("Usage")}  summonmade <command> [values] [flags]`,
    "",
    ...sections.flatMap((s) => [s, ""]),
    `${bold("Global flags")}\n${pad(GLOBAL_FLAGS)}`,
    "",
    dim("Run summonmade <command> --help for the flags of a command. Docs: https://summonmade.com/docs/cli/"),
  ].join("\n");
}

const firstSentence = (text: string) => /^.*?\.(?=\s|$)/.exec(text)?.[0] ?? text;

function commandHelp(c: Command): string {
  return [
    `${bold("Usage")}  ${usageOf(c)} [flags]`,
    "",
    c.summary,
    ...(c.flags?.length ? ["", bold("Flags"), pad(c.flags)] : []),
    ...(c.operations?.length ? ["", dim(`API: ${c.operations.join(", ")}`)] : []),
  ].join("\n");
}

function groupHelp(word: string): string | undefined {
  const found = commands.filter((c) => c.words[0] === word);
  if (!found.length) return undefined;
  return [`${bold("Commands")}`, pad(found.map((c) => [`${c.words.join(" ")}${c.usage ? ` ${c.usage}` : ""}`, firstSentence(c.summary)]))].join("\n");
}

/** Where the CLI writes: standard output and standard error by default. */
export interface Io {
  out: (data: string | Uint8Array) => void;
  err: (text: string) => void;
}

const stdio: Io = {
  out: (data) => process.stdout.write(data),
  err: (text) => process.stderr.write(text),
};

/** Runs the CLI with the arguments after `summonmade`; returns the exit code. */
export async function main(argv: string[], io: Io = stdio): Promise<number> {
  let args: Args;
  try {
    args = parseArgs(argv);
  } catch (error) {
    io.err(`${red("Error:")} ${(error as Error).message}\n`);
    return 2;
  }
  const json = bool(args, "json");
  setColor(args.flags.has("color") ? bool(args, "color") : undefined);
  const quiet = bool(args, "quiet");
  const print = (text: string) => io.out(`${text}\n`);

  if (bool(args, "version")) {
    print(json ? JSON.stringify({ version: VERSION, api: apiVersion, node: process.versions.node }) : `summonmade ${VERSION} (API ${apiVersion}, Node.js ${process.versions.node})`);
    return 0;
  }
  const words = args.positional[0] === "help" ? args.positional.slice(1) : args.positional;
  const help = bool(args, "help") || args.positional[0] === "help";
  const found = findCommand(words);
  if (!found) {
    if (!words.length) {
      print(mainHelp());
      return 0;
    }
    const group = groupHelp(words[0]);
    if (group && (help || words.length === 1)) {
      print(group);
      return help ? 0 : 2;
    }
    io.err(`${red("Error:")} Unknown command ${words.join(" ")}. Run summonmade --help for the commands.\n`);
    return 2;
  }
  if (help) {
    print(commandHelp(found.command));
    return 0;
  }

  const own = new Map(args.flags);
  for (const name of GLOBAL_NAMES) own.delete(name);
  const url = flag(args, "url");
  const apiKeyFlag = flag(args, "api-key");
  let client: Client | undefined;
  const ctx: Ctx = {
    args: { positional: args.positional, flags: own },
    values: found.rest,
    json,
    url,
    apiKey: apiKeyFlag === undefined ? undefined : readValue(apiKeyFlag).trim(),
    agent: flag(args, "agent"),
    client: () => {
      client ??= new Client({ url, apiKey: ctx.apiKey, agent: ctx.agent ?? process.env.SUMMONMADE_AGENT });
      return client;
    },
    print,
    write: io.out,
    note: (text) => {
      if (!quiet) io.err(`${text}\n`);
    },
    result: (data, view) => {
      if (json) print(JSON.stringify(data, null, 2));
      else print(view ? view(data) : plain(data));
    },
  };
  try {
    return (await found.command.run(ctx)) ?? 0;
  } catch (error) {
    return report(error, json, found.command, io);
  }
}

function report(error: unknown, json: boolean, command: Command, io: Io): number {
  const usage = error instanceof UsageError;
  const message = error instanceof Error ? error.message : String(error);
  if (json) {
    const body = error instanceof ApiError ? { message, status: error.status, problem: error.body } : { message };
    io.out(`${JSON.stringify({ error: body }, null, 2)}\n`);
  } else {
    io.err(`${red("Error:")} ${message}\n`);
    if (usage) io.err(`${dim(`Usage: ${usageOf(command)}. Run summonmade ${command.words.join(" ")} --help for the flags.`)}\n`);
    else if (!(error instanceof ApiError) && !(error instanceof AuthError) && process.env.SUMMONMADE_DEBUG && error instanceof Error) io.err(`${error.stack}\n`);
  }
  return usage ? 2 : 1;
}
